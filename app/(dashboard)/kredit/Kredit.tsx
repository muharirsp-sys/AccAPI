/*
 * Tujuan: Layar pemeriksaan kredit (owner Q1025, Q1037, Q1038, Q1061-Q1063). Credit Control memutus pengajuan, melihat order yang tokonya menunggak di principal lain, dan menagih pengembalian batas;
 *   Admin Collection dan Kasir melihat langkahnya; Sales dan Admin Order melihat pengajuannya sendiri.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/kredit, ./Toko, components/order/PeriksaKredit (FormAjukan), lib/kredit/aturan, components/fiori. Main Functions: Kredit (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, DaftarNilai, EmptyState, FlexibleColumnLayout, ListItem, MessageStrip, Nama, ResponsiveTable, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { FormAjukan, URL_KREDIT, bacaKredit, type Ajuan, type IzinKredit } from "@/components/order/PeriksaKredit";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { durasi } from "@/lib/kasus/aturan";
import { MASA_PENGECUALIAN_HARI, SEBAB, STATUS, TARGET_MENIT, nomorRef, type Aksi, type Keputusan } from "@/lib/kredit/aturan";
import type { BarisIzin, BarisPengajuan, OrderBerisiko, RinciPengajuan } from "@/lib/kredit/db";
import { rupiah } from "@/lib/promo-ui";
import { hariIniWita, tanggalWita, waktuWita } from "@/lib/tampil";
import { DaftarToko, PosisiDivisi, RinciToko, teksBatas } from "./Toko";

const BAGIAN = { pengajuan: "Pengajuan", order: "Order berisiko", toko: "Toko", pengecualian: "Pengecualian" } as const;
type Bagian = keyof typeof BAGIAN;
const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_KREDIT, { aksi, ...isi });
const Lencana = ({ r }: { r: Pick<BarisPengajuan, "status"> }) => <StatusBadge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusBadge>;

export default function Kredit({ bagianAwal, idAwal, tokoAwal, lapor }: { bagianAwal: string; idAwal: string; tokoAwal: string; lapor: string }) {
    const [pilih, setPilih] = useState(bagianAwal as Bagian), [kabar, setKabar] = useState(""), [ajuan, setAjuan] = useState<Ajuan | null>(lapor ? { sebab: ["sudah_bayar"], kode: lapor } : null), [selesai, setSelesai] = useState(false);
    const [load, ulang] = useLoad(useCallback(() => bacaKredit<{ rows: BarisPengajuan[]; izin: IzinKredit }>({ bagian: "pengajuan", ...(selesai ? { selesai: "1" } : {}) }), [selesai]), { pertahankan: true }), izin = load.data?.izin;
    const boleh = izin?.rincian ? Object.keys(BAGIAN) as Bagian[] : ["pengajuan" as const], bagian = boleh.includes(pilih) ? pilih : "pengajuan";
    // `lapor` tetap di alamat: dibuka dari kunjungan yang belum check-out, dan tanpa itu halamannya ditutup lagi (lib/form-kontrol/terbuka.ts) sebelum kabarnya terbaca.
    const alamat = (q: string) => window.history.replaceState(null, "", `/kredit${q}${lapor ? `${q ? "&" : "?"}lapor=${encodeURIComponent(lapor)}` : ""}`), pindah = (b: Bagian) => { setPilih(b); setKabar(""); alamat(`?bagian=${b}`); };
    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Pemeriksaan Kredit</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Pemeriksaan Kredit</h1><span className="fi-spacer" />
                    {izin?.ajukan && !izin.rincian && <Button variant="primary" onClick={() => setAjuan({ sebab: izin.petugas ? ["sudah_bayar", "batas"] : ["sudah_bayar"], petugas: izin.petugas })}>{izin.petugas ? "Ajukan pemeriksaan" : "Toko sudah bayar"}</Button>}</div>
                <p>{izin?.rincian ? "Piutang toko di semua principal, dan order yang menunggu putusan." : izin?.periksa ? "Bukti bayar yang menunggu Anda periksa." : "Toko yang Anda laporkan sudah bayar, dan hasil pemeriksaannya."}</p>
                {boleh.length > 1 && <div className="fi-segs" role="group" aria-label="Bagian">{boleh.map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => pindah(b)}>{BAGIAN[b]}</button>)}</div>}
            </header>
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {bagian === "pengajuan" && <Pengajuan load={load} ulang={ulang} selesai={selesai} onSelesai={setSelesai} awal={idAwal} onBuka={(id) => alamat(id ? `?id=${id}` : "")} onKabar={setKabar} />}
            {bagian === "order" && <OrderRisiko putus={izin?.putus ?? false} onAjukan={setAjuan} onKabar={setKabar} />}
            {bagian === "toko" && <DaftarToko awal={tokoAwal} onBuka={(no) => alamat(no ? `?bagian=toko&no=${encodeURIComponent(no)}` : "?bagian=toko")} />}
            {bagian === "pengecualian" && <Pengecualian />}
            {ajuan && <FormAjukan ajuan={ajuan} onTutup={() => setAjuan(null)} onJadi={(t) => { setAjuan(null); ulang(); pindah("pengajuan"); setKabar(t); }} />}
        </div>
    );
}

/** Sama dengan lib/kredit/db MAKS_DAFTAR (modul server, tidak diimpor klien). */
const MAKS = 300;
type MuatPengajuan = Parameters<typeof Tunggu>[0]["load"] & { data?: { rows: BarisPengajuan[]; izin: IzinKredit } };
function Pengajuan({ load, ulang, selesai, onSelesai, awal, onBuka, onKabar }: { load: MuatPengajuan; ulang: () => void; selesai: boolean; onSelesai: (v: boolean) => void; awal: string; onBuka: (id: string) => void; onKabar: (t: string) => void }) {
    const [buka, setBuka] = useState(awal), rows = load.data?.rows, lihat = (id: string) => { setBuka(id); onBuka(id); };
    const daftar = (
        <Section title={selesai ? "Selesai, 30 hari" : "Berjalan"} subtitle={rows ? rows.length >= MAKS ? `${MAKS} pertama` : `${rows.length} pengajuan` : undefined}>
            <div className="fi-sect-in grid gap-3">
                <div className="fi-segs" role="group" aria-label="Status"><button type="button" aria-pressed={!selesai} onClick={() => onSelesai(false)}>Berjalan</button><button type="button" aria-pressed={selesai} onClick={() => onSelesai(true)}>Selesai</button></div>
                <Tunggu load={load} ulang={ulang} label="Pengajuan" />
            </div>
            {rows && (rows.length === 0 ? <EmptyState title={selesai ? "Belum ada yang selesai" : "Tidak ada pengajuan yang berjalan"} />
                : <ul>{rows.map((r) => <li key={r.id}><ListItem doc={r.orderRef ? `Order ${nomorRef(r.orderRef)}` : r.bukti ? `Bukti ${r.bukti.ref}` : SEBAB[r.sebab]} amount={r.nilai !== null ? rupiah(r.nilai) : r.bukti?.nominal ? rupiah(r.bukti.nominal) : undefined} title={r.toko} current={buka === String(r.id)} badge={<Lencana r={r} />} onClick={() => lihat(String(r.id))}
                    meta={<>{r.divisi}, {waktuWita(r.pada)}{r.lewat && <b style={{ color: "var(--warn)" }}>, menunggu {durasi(r.menit!)}</b>}</>} /></li>)}</ul>)}
        </Section>
    );
    return <FlexibleColumnLayout list={daftar} detailOpen={Boolean(buka)} onBack={() => lihat("")} listLabel="Daftar pengajuan" detailLabel="Rincian pengajuan"
        detail={buka ? <Rinci key={buka} id={buka} onKabar={(t) => { onKabar(t); ulang(); }} /> : <EmptyState title="Pilih pengajuan" message={`Target tiap langkah ${TARGET_MENIT} menit kerja.`} />} />;
}

const LANGKAH: Record<string, string> = { ajukan: "Diajukan", bukti: "Bukti diperiksa", verifikasi: "Uang masuk diperiksa", putus: "Diputuskan", teruskan: "Diteruskan sesuai aturan", batal: "Dibatalkan" };
const TOMBOL: Record<Aksi, string> = { bukti: "Periksa bukti", verifikasi: "Periksa uang masuk", putus: "Putuskan", batal: "Batalkan pengajuan" };
function Rinci({ id, onKabar }: { id: string; onKabar: (t: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => bacaKredit<RinciPengajuan>({ bagian: "satu", id }), [id])), [aksi, setAksi] = useState<Aksi | null>(null), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Rincian pengajuan" />;
    // Dibaca ulang saat ditutup: penolakan "baru saja diubah orang lain" langsung terlihat keadaannya.
    const p = d.pengajuan, b = p.bukti, tutup = () => { setAksi(null); ulang(); };
    return (
        <Section title={p.toko} subtitle={`${p.divisi}, ${p.customerNo}`} actions={p.aksi.length > 0 ? <span className="fi-btnrow">{p.aksi.map((a) => <Button key={a} variant={a === "batal" ? "tertiary" : "primary"} onClick={() => setAksi(a)}>{TOMBOL[a]}</Button>)}</span> : undefined}>
            <div className="fi-sect-in grid gap-4">
                <Tunggu load={load} ulang={ulang} label="Rincian pengajuan" />
                <div><Lencana r={p} /></div>
                {p.pesan && <p>{p.pesan}</p>}
                <DaftarNilai label="Pengajuan" items={[{ key: "sebab", nama: SEBAB[p.sebab], ket: p.catatan }, ...(p.orderRef ? [{ key: "order", nama: `Order ${nomorRef(p.orderRef)}`, nilai: p.nilai !== null ? rupiah(p.nilai) : undefined,
                    ket: d.antre ? (p.status === "ditahan" || p.menit !== null ? "Tidak dikirim ke Accurate selama diperiksa." : "Ada di Antrean Faktur.") : "Tidak ada di Antrean Faktur." }] : []),
                    ...(b ? [{ key: "bukti", nama: `Bukti ${b.ref}`, nilai: b.nominal !== null ? rupiah(b.nominal) : undefined, ket: <>{b.tanggal && `Dibayar ${tanggalWita(b.tanggal)}. `}{b.berkas ? <a href={`${URL_KREDIT}/bukti?id=${p.id}`} target="_blank" rel="noreferrer">Buka fotonya</a> : "Tanpa foto."}{d.pernah.length > 0 && <b style={{ color: "var(--warn)" }}> Nomor bukti ini pernah diajukan {tanggalWita(d.pernah[0].pada)}: {STATUS[d.pernah[0].status].label.toLowerCase()}.</b>}</>,
                        ketNilai: b.hasil === "cocok" ? "Uangnya masuk" : b.hasil === "tidak_cocok" ? "Tidak cocok" : undefined }] : []),
                    ...(p.izin ? [{ key: "izin", nama: "Pengecualian", nilai: rupiah(p.izin.nilai), ket: `Berlaku sampai ${tanggalWita(p.izin.sampai)}. Buka batasnya di Accurate, lalu kembalikan sesudah tanggal itu.` }] : [])]} />
                {d.posisi && <section aria-label="Piutang toko"><h3 className="fi-label">Piutang per principal</h3>
                    {d.memenuhi !== null && <p>{d.memenuhi ? "Order ini masih dalam batas principalnya." : "Order ini melewati batas principalnya."}</p>}
                    <PosisiDivisi divisi={[d.posisi.sendiri, ...d.posisi.lain]} utama={p.orderRef ? p.customerNo : undefined} /></section>}
                <section aria-label="Riwayat"><h3 className="fi-label">Riwayat</h3><DaftarNilai items={d.jejak.map((j, i) => ({ key: String(i), nama: LANGKAH[j.aksi] ?? j.aksi, nilai: j.aksi === "putus" ? STATUS[j.status].label : undefined, ket: <><Nama>{j.nama}</Nama>, {waktuWita(j.pada)}{j.isi && `. ${j.isi}`}</> }))} /></section>
            </div>
            {aksi === "putus" && <FormPutus p={p} versi={d.versi} memenuhi={d.memenuhi} onTutup={tutup} onJadi={(t) => { setAksi(null); ulang(); onKabar(t); }} />}
            {aksi && aksi !== "putus" && <FormLangkah aksi={aksi} p={p} versi={d.versi} onTutup={tutup} onJadi={(t) => { setAksi(null); ulang(); onKabar(t); }} />}
        </Section>
    );
}

type Jadi = { p: BarisPengajuan; versi: number; onTutup: () => void; onJadi: (kabar: string) => void };
function FormLangkah({ aksi, p, versi, onTutup, onJadi }: Jadi & { aksi: Exclude<Aksi, "putus"> }) {
    const [cocok, setCocok] = useState<boolean | null>(null), [alasan, setAlasan] = useState(""), batal = aksi === "batal", wajib = batal || cocok === false, uang = aksi === "verifikasi";
    return (
        <ConfirmDialog open onClose={onTutup} tone={batal ? "negative" : "primary"} title={batal ? "Batalkan pengajuan ini?" : uang ? "Uangnya sudah masuk?" : "Buktinya benar?"} confirmLabel={batal ? "Batalkan pengajuan" : "Simpan"} cancelLabel="Kembali"
            description={batal ? (p.orderRef ? "Ordernya bisa dikirim ke Accurate lagi." : "Laporannya ditutup tanpa pemeriksaan.") : uang ? "Cocokkan dengan mutasi bank, setoran Kasir, atau pelunasan." : "Cocokkan nomor, nominal, dan tanggalnya dengan foto bukti."}
            confirmDisabled={!batal && cocok === null ? "Pilih hasilnya" : wajib && alasan.trim().length < 10 ? "Tulis alasannya (minimal 10 huruf)" : undefined}
            onConfirm={async () => { await tindak(aksi, { id: p.id, versi, alasan, ...(cocok !== null ? { cocok } : {}) }); onJadi(batal ? "Pengajuan dibatalkan." : cocok && !uang ? "Diteruskan ke Kasir atau Finance." : "Diteruskan ke Credit Control."); }}>
            <div className="grid gap-3">
                {!batal && <div className="fi-segs" role="group" aria-label="Hasil"><button type="button" aria-pressed={cocok === true} onClick={() => setCocok(true)}>{uang ? "Sudah masuk" : "Benar"}</button><button type="button" aria-pressed={cocok === false} onClick={() => setCocok(false)}>{uang ? "Tidak ditemukan" : "Tidak cocok"}</button></div>}
                {(wajib || cocok) && <FormField label={wajib ? "Alasan" : "Catatan"} required={wajib}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>}
            </div>
        </ConfirmDialog>
    );
}
const PUTUSAN: Record<Keputusan, { label: string; akibat: string; kabar: string }> = {
    diteruskan: { label: "Teruskan", akibat: "Ordernya boleh dikirim ke Accurate. Batas toko tidak berubah.", kabar: "Pengajuan diteruskan." },
    ditahan: { label: "Tahan", akibat: "Ordernya tidak dikirim ke Accurate sampai Anda memutuskan lagi.", kabar: "Pengajuan ditahan." },
    pengecualian: { label: "Beri pengecualian", akibat: "Aplikasi ini tidak mengubah Accurate. Buka batas tokonya di Accurate, lalu kembalikan sesudah tanggalnya lewat.", kabar: "Pengecualian dicatat. Buka batas tokonya di Accurate." },
};
function FormPutus({ p, versi, memenuhi, onTutup, onJadi }: Jadi & { memenuhi: boolean | null }) {
    const izin = p.sebab !== "lintas" && (p.sebab !== "sudah_bayar" || p.bukti?.hasil === "cocok"), pilihan = (Object.keys(PUTUSAN) as Keputusan[]).filter((k) => k !== "pengecualian" || izin).filter((k) => k !== "ditahan" || p.status !== "ditahan");
    const [k, setK] = useState<Keputusan | null>(null), [x, setX] = useState({ alasan: "", pesan: "", nilai: p.nilai !== null ? String(Math.ceil(p.nilai)) : "", sampai: "" }), hariIni = hariIniWita(), nilai = angkaIsian(x.nilai.replaceAll(".", ""));
    const akhir = new Date(Date.parse(hariIni) + MASA_PENGECUALIAN_HARI * 86_400_000).toISOString().slice(0, 10);
    const kurang = !k ? "Pilih keputusannya" : k === "pengecualian" && !nilai ? "Isi nilai paling banyak" : k === "pengecualian" && p.nilai !== null && nilai! < p.nilai ? "Nilainya lebih kecil dari nilai order" : k === "pengecualian" && !x.sampai ? "Isi tanggal berakhirnya" : x.alasan.trim().length < 10 ? "Tulis alasannya (minimal 10 huruf)" : undefined;
    return (
        <ConfirmDialog open onClose={onTutup} title={p.orderRef ? `Putuskan order ${nomorRef(p.orderRef)}` : `Putuskan laporan ${p.toko}`} confirmLabel={k ? PUTUSAN[k].label : "Simpan"} confirmDisabled={kurang} onConfirm={async () => { await tindak("putus", { id: p.id, versi, keputusan: k, ...x, nilai }); onJadi(PUTUSAN[k!].kabar); }}>
            <div className="grid gap-3">
                <div className="fi-segs" role="group" aria-label="Keputusan">{pilihan.map((q) => <button key={q} type="button" aria-pressed={k === q} onClick={() => setK(q)}>{PUTUSAN[q].label}</button>)}</div>
                {k && <p className="fi-small">{PUTUSAN[k].akibat}{k === "diteruskan" && memenuhi === false && " Order ini melewati batasnya, jadi Accurate bisa menolaknya."}{k === "pengecualian" && p.orderRef && " Ordernya langsung bisa dikirim, dan tidak ditahan lagi walau tanggalnya lewat."}</p>}
                {k === "pengecualian" && <div className="fi-formgrid">
                    <FormField label="Nilai paling banyak" required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="numeric" value={x.nilai} onChange={(e) => setX({ ...x, nilai: e.target.value })} />}</FormField>
                    <FormField label="Berlaku sampai" required>{(a) => <input {...a} type="date" className="fi-input" min={hariIni} max={akhir} value={x.sampai} onChange={(e) => setX({ ...x, sampai: e.target.value })} />}</FormField>
                </div>}
                <FormField label="Alasan" required help={k === "ditahan" && (p.sebab === "lintas" || memenuhi) ? "Tulis kebijakan perusahaan yang menahannya." : "Hanya dilihat Credit Control."}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={x.alasan} onChange={(e) => setX({ ...x, alasan: e.target.value })} />}</FormField>
                <FormField label="Pesan untuk yang mengajukan" help="Jangan sebut piutang di principal lain.">{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={300} value={x.pesan} onChange={(e) => setX({ ...x, pesan: e.target.value })} />}</FormField>
            </div>
        </ConfirmDialog>
    );
}

/** Q1062: order yang memenuhi aturannya sendiri diteruskan; tunggakan di principal lain hanya peringatan. */
function OrderRisiko({ putus, onAjukan, onKabar }: { putus: boolean; onAjukan: (a: Ajuan) => void; onKabar: (t: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => bacaKredit<{ rows: OrderBerisiko[] }>({ bagian: "order" }), []), { pertahankan: true }), [buka, setBuka] = useState(""), [terus, setTerus] = useState(false), rows = load.data?.rows, o = rows?.find((r) => r.ref === buka);
    const daftar = (
        <Section title="Belum dikirim" subtitle={rows ? `${rows.length} order` : undefined}>
            <div className="fi-sect-in grid gap-3"><Tunggu load={load} ulang={ulang} label="Order berisiko" /><p className="fi-small fi-muted">Tokonya ditahan atau menunggak lebih dari 30 hari di atas batas pada principal lain. Order tetap bisa dikirim sampai pemeriksaannya diajukan.</p></div>
            {rows && (rows.length === 0 ? <EmptyState title="Tidak ada order yang perlu dilihat" /> : <ul>{rows.map((r) => <li key={r.ref}><ListItem doc={`Order ${nomorRef(r.ref)}`} amount={rupiah(r.nilai)} title={r.toko} current={buka === r.ref} onClick={() => setBuka(r.ref)} meta={`${r.divisi}. Menunggak di ${[...new Set(r.lain.map((d) => d.divisi))].join(", ")}`}
                badge={r.ditolak ? <StatusBadge tone="neg">Ditolak Accurate</StatusBadge> : r.memenuhi ? <StatusBadge tone="pos">Dalam batasnya</StatusBadge> : <StatusBadge tone="warn">Lewat batasnya</StatusBadge>} /></li>)}</ul>)}
        </Section>
    );
    return (
        <>
            <FlexibleColumnLayout list={daftar} detailOpen={Boolean(o)} onBack={() => setBuka("")} listLabel="Order berisiko" detailLabel="Piutang toko" detail={o ? <RinciToko key={o.ref} no={o.customerNo} utama={o.customerNo} aksi={<span className="fi-btnrow">
                {putus && o.memenuhi && <Button variant="primary" onClick={() => setTerus(true)}>Teruskan sesuai aturan</Button>}
                <Button onClick={() => onAjukan({ sebab: o.memenuhi ? ["lintas", "sudah_bayar"] : ["batas", "lintas", "sudah_bayar"], order: { ref: o.ref, nomor: nomorRef(o.ref) } })}>Ajukan pemeriksaan kredit</Button></span>} /> : <EmptyState title="Pilih order" message="Piutang tokonya di tiap principal tampil di sini." />} />
            {o && terus && <ConfirmDialog open onClose={() => setTerus(false)} title={`Teruskan order ${nomorRef(o.ref)}?`} description="Order ini dalam batas principalnya. Peringatannya ditutup dan keputusan Anda dicatat." facts={[["Toko", o.toko], ["Nilai order", rupiah(o.nilai)]]} confirmLabel="Teruskan"
                onConfirm={async () => { await tindak("teruskan", { orderRef: o.ref }); setTerus(false); setBuka(""); ulang(); onKabar(`Order ${nomorRef(o.ref)} diteruskan.`); }} />}
        </>
    );
}

const KEADAAN: Record<BarisIzin["keadaan"], [Tone, string]> = { kembalikan: ["neg", "Kembalikan batasnya"], belum_dibuka: ["warn", "Belum dibuka di Accurate"], berjalan: ["info", "Sedang berlaku"], selesai: ["pos", "Sudah kembali"] };
function Pengecualian() {
    const [load, ulang] = useLoad(useCallback(() => bacaKredit<{ rows: BarisIzin[] }>({ bagian: "pengecualian" }), [])), rows = load.data?.rows, kembali = rows?.filter((r) => r.keadaan === "kembalikan").length ?? 0;
    const lencana = (r: BarisIzin) => <StatusBadge tone={KEADAAN[r.keadaan][0]}>{KEADAAN[r.keadaan][1]}</StatusBadge>, batas = (r: BarisIzin) => (r.keadaan === "berjalan" || r.keadaan === "kembalikan" ? `${teksBatas(r.kini)}, semula ${teksBatas(r.asal)}` : teksBatas(r.asal));
    return (
        <>
            <Tunggu load={load} ulang={ulang} label="Pengecualian" />
            {kembali > 0 && <MessageStrip tone="warn" title={`${kembali} batas toko belum dikembalikan.`}>Masa pengecualiannya sudah lewat. Kembalikan di Accurate; statusnya di sini berubah sendiri.</MessageStrip>}
            {rows && <ResponsiveTable<BarisIzin> title="Pengecualian batas" count={rows.length} rows={rows} rowKey={(r) => String(r.id)} empty={{ title: "Belum ada pengecualian", message: "Pengecualian yang Anda setujui tampil di sini sampai batasnya kembali." }}
                columns={[{ key: "toko", header: "Toko", cell: (r) => <><Nama>{r.toko}</Nama><span className="fi-codes">{r.divisi}, {r.customerNo}</span></> }, { key: "nilai", header: "Paling banyak", align: "end", cell: (r) => <span className="fi-tnum">{rupiah(r.nilai)}</span> },
                    { key: "sampai", header: "Sampai", cell: (r) => tanggalWita(r.sampai) }, { key: "batas", header: "Batas di Accurate", cell: batas }, { key: "alasan", header: "Alasan", secondary: true, cell: (r) => <>{r.alasan}<span className="fi-codes"><Nama>{r.pemutus}</Nama></span></> }, { key: "status", header: "Status", cell: lencana }]}
                mobileItem={(r) => <ListItem doc={r.customerNo} amount={rupiah(r.nilai)} title={r.toko} meta={`${r.divisi}, sampai ${tanggalWita(r.sampai)}. ${batas(r)}`} badge={lencana(r)} />} />}
        </>
    );
}
