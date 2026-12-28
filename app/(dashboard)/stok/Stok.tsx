/*
 * Tujuan: Layar stok (owner Q168, Q326, Q1023, Q1064, Q1065). Tiap bagian menjawab satu pertanyaan: berapa yang masih bisa dipesan dan kenapa, permintaan mana yang belum terpenuhi, berapa penjualan
 *   yang mungkin hilang, dan Sales Order lama mana yang perlu ditutup di Accurate.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/stok, lib/stok/aturan, components/fiori. Main Functions: Stok (default). Side Effects: HTTP, alamat halaman.
 */
"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Button, DaftarNilai, EmptyState, FlexibleColumnLayout, ListItem, MessageStrip, Nama, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { Tunggu, angkaIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { rupiah } from "@/lib/promo-ui";
import { JENIS_DOK, JENIS_TAHAN, LABEL_STATUS, MASA_HARI } from "@/lib/stok/aturan";
import type { BarisHilang, BarisKurang, BarisStok, RinciStok } from "@/lib/stok/db";
import type { SoLama } from "@/lib/stok/so";
import { tanggalWita, waktuWita } from "@/lib/tampil";

const URL_STOK = "/api/stok";
const muat = <T,>(kueri: Record<string, string>) => baca(`${URL_STOK}?${new URLSearchParams(kueri)}`, (j) => j as unknown as T, "Data stok gagal dimuat.");
const tindak = (aksi: string, isi: Record<string, unknown>) => kirim(URL_STOK, { aksi, ...isi });
const BAGIAN = { barang: "Sisa barang", kurang: "Barang kurang", hilang: "Penjualan hilang", so_lama: "Sales Order lama" } as const;
type Bagian = keyof typeof BAGIAN;
type Izin = { khusus: boolean; atur: boolean; petugas: boolean };
type DataBarang = { rows: BarisStok[]; peringatan: string | null; izin: Izin };

export default function Stok({ awal, barangAwal }: { awal: string; barangAwal: string }) {
    const [ketik, setKetik] = useState(""), [cari, setCari] = useState(""), [pilih, setPilih] = useState(awal as Bagian), [kabar, setKabar] = useState("");
    useEffect(() => { const t = setTimeout(() => setCari(ketik.trim()), 300); return () => clearTimeout(t); }, [ketik]);
    const [load, ulang] = useLoad(useCallback(() => muat<DataBarang>({ bagian: "barang", cari }), [cari]), { pertahankan: true }), izin = load.data?.izin;
    const boleh = (Object.keys(BAGIAN) as Bagian[]).filter((b) => b === "barang" || b === "kurang" || izin?.khusus), bagian = boleh.includes(pilih) ? pilih : "barang";
    const pindah = (b: Bagian) => { setPilih(b); setKabar(""); window.history.replaceState(null, "", `/stok?bagian=${b}`); };
    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Gudang</span></li><li><span aria-current="page">Stok</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Stok</h1></div>
                <p>Sisa yang bisa dipesan: stok gudang utama dikurangi order yang belum difakturkan dan barang yang ditahan.</p>
                <div className="fi-segs" role="group" aria-label="Bagian">{boleh.map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => pindah(b)}>{BAGIAN[b]}</button>)}</div>
            </header>
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {bagian === "barang" && <Barang load={load} ulang={ulang} ketik={ketik} onKetik={setKetik} cari={cari} awal={barangAwal} onKabar={setKabar} />}
            {bagian === "kurang" && <Kurang petugas={izin?.petugas ?? false} onKabar={setKabar} />}
            {bagian === "hilang" && <Hilang />}
            {bagian === "so_lama" && <SoLamaDaftar />}
        </div>
    );
}

const Sisa = ({ r }: { r: BarisStok }) => (r.bisa === null ? <StatusBadge tone="neu">Belum terbaca</StatusBadge> : r.bisa > 0 ? <b className="fi-tnum">{r.teks}</b> : <StatusBadge tone="neg">{r.bisa < 0 ? "Dipesan melebihi stok" : "Habis"}</StatusBadge>);
function Barang({ load, ulang, ketik, onKetik, cari, awal, onKabar }: { load: Parameters<typeof Tunggu>[0]["load"] & { data?: DataBarang }; ulang: () => void; ketik: string; onKetik: (v: string) => void; cari: string; awal: string; onKabar: (t: string) => void }) {
    const [buka, setBuka] = useState(awal), d = load.data;
    const lihat = (no: string) => { setBuka(no); window.history.replaceState(null, "", no ? `/stok?barang=${encodeURIComponent(no)}` : "/stok"); };
    const daftar = (
        <Section title={cari ? "Hasil pencarian" : "Sedang dipesan atau ditahan"} subtitle={d ? `${d.rows.length} barang` : undefined}>
            <div className="fi-sect-in grid gap-3">
                <FormField label="Cari barang" help="Kode atau sebagian nama.">{(a) => <input {...a} type="search" className="fi-input" autoComplete="off" value={ketik} onChange={(e) => onKetik(e.target.value)} />}</FormField>
                <Tunggu load={load} ulang={ulang} label="Sisa barang" />
                {d?.peringatan && <MessageStrip tone="warn">{d.peringatan}</MessageStrip>}
            </div>
            {d && (d.rows.length === 0
                ? cari ? <EmptyState title={`Tidak ada barang "${cari}"`} message="Coba kata yang lebih pendek atau kode barangnya." /> : <EmptyState title="Tidak ada barang yang sedang dipesan" message="Cari barang untuk melihat stoknya." />
                : <ul>{d.rows.map((r) => <li key={r.no}><ListItem doc={r.no} title={r.nama} current={buka === r.no} badge={<Sisa r={r} />} onClick={() => lihat(r.no)}
                    meta={[`Stok ${r.stokTeks ?? "belum terbaca"}`, r.dipesanTeks && `dipesan ${r.dipesanTeks}`, r.tahanTeks && `ditahan ${r.tahanTeks}`].filter(Boolean).join(", ")} /></li>)}</ul>)}
        </Section>
    );
    return <FlexibleColumnLayout list={daftar} detailOpen={Boolean(buka)} onBack={() => lihat("")} listLabel="Daftar barang" detailLabel="Rincian barang" 
        detail={buka ? <Rinci key={buka} no={buka} atur={d?.izin.atur ?? false} petugas={d?.izin.petugas ?? false} onKabar={(t) => { onKabar(t); ulang(); }} /> : <EmptyState title="Pilih barang" message="Order yang mengurangi stoknya tampil di sini." />} />;
}

/** Tombol teks sejajar dengan tulisan di atasnya. */
const RATA = { marginLeft: "calc(-1 * var(--ctl-px))" } as const;
type Aksi = { jenis: "tahan" } | { jenis: "tahan_lepas"; id: number; teks: string } | { jenis: "order_lepas" | "order_hitung"; dokumen: string; nomor: string };
function Rinci({ no, atur, petugas, onKabar }: { no: string; atur: boolean; petugas: boolean; onKabar: (t: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => muat<RinciStok>({ bagian: "rinci", no }), [no])), [aksi, setAksi] = useState<Aksi | null>(null), [lain, setLain] = useState(false), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Rincian barang" />;
    const b = d.barang, selesai = (t: string) => { setAksi(null); ulang(); onKabar(t); }, polos = { listStyle: "none", margin: 0, padding: 0 } as const, garis = { borderTop: "1px solid var(--line)", padding: "8px 0" } as const;
    return (
        <Section title={b.nama} subtitle={[b.no, b.divisi].filter(Boolean).join(", ")} actions={atur ? <Button onClick={() => setAksi({ jenis: "tahan" })}>Tahan barang</Button> : undefined}>
            <div className="fi-sect-in grid gap-4">
                <Tunggu load={load} ulang={ulang} label="Rincian barang" />
                <DaftarNilai label="Perhitungan" items={[{ key: "stok", nama: "Stok gudang", nilai: b.stokTeks ?? "Belum terbaca" }, { key: "pesan", nama: "Dipesan, belum difakturkan", nilai: b.dipesanTeks || "0" }, { key: "tahan", nama: "Ditahan", nilai: b.tahanTeks || "0" },
                    { key: "bisa", nama: "Bisa dipesan", nilai: b.teks ?? "Belum terbaca", nada: b.bisa !== null && b.bisa <= 0 ? "neg" : undefined }]} />
                {d.peringatan && <MessageStrip tone="warn">{d.peringatan}</MessageStrip>}
                {d.order.length > 0 && <section aria-label="Order yang mengurangi stok"><h3 className="fi-label">Dipesan oleh</h3><ul style={polos}>{d.order.map((o, i) => (
                    <li key={i} className="flex items-start justify-between gap-3" style={garis}><span className="min-w-0"><Nama>{o.toko}</Nama><span className="fi-small fi-muted" style={{ display: "block" }}>{JENIS_DOK[o.jenis]} {o.nomor}, {tanggalWita(o.tanggal)}</span>
                        {atur && o.jenis !== "permintaan" && <Button variant="tertiary" style={RATA} onClick={() => setAksi({ jenis: "order_lepas", dokumen: o.dokumen, nomor: o.nomor })} aria-label={`Order ${o.nomor} tidak jadi`}>Tidak jadi</Button>}</span><b className="fi-tnum" style={{ whiteSpace: "nowrap" }}>{o.teks}</b></li>))}</ul>
                    <p className="fi-small fi-muted">Order berhenti mengurangi stok saat difakturkan, atau {MASA_HARI} hari sesudah tanggalnya.</p></section>}
                {d.tahan.length > 0 && <section aria-label="Barang yang ditahan"><h3 className="fi-label">Ditahan</h3><ul style={polos}>{d.tahan.map((t, i) => (
                    <li key={t.id ?? `gudang-${i}`} className="flex items-start justify-between gap-3" style={garis}><span className="min-w-0">{t.jenis}<span className="fi-small fi-muted" style={{ display: "block", overflowWrap: "anywhere" }}>{t.alasan}. {t.nama}, {waktuWita(t.pada)}{t.sampai ? `, sampai ${tanggalWita(t.sampai)}` : ""}</span>
                        {atur && t.id !== null && <Button variant="tertiary" style={RATA} onClick={() => setAksi({ jenis: "tahan_lepas", id: t.id!, teks: t.teks })} aria-label={`Lepas ${t.teks}`}>Lepas</Button>}</span><b className="fi-tnum" style={{ whiteSpace: "nowrap" }}>{t.teks}</b></li>))}</ul></section>}
                {d.dilepas.length > 0 && <section aria-label="Order yang dilepas"><h3 className="fi-label">Order yang dinyatakan tidak jadi</h3><ul style={polos}>{d.dilepas.map((o, i) => (
                    <li key={i} className="flex items-start justify-between gap-3" style={garis}><span className="min-w-0"><Nama>{o.toko}</Nama><span className="fi-small fi-muted" style={{ display: "block", overflowWrap: "anywhere" }}>{o.nomor}. {o.alasan}. {o.nama}</span>
                        {atur && <Button variant="tertiary" style={RATA} onClick={() => setAksi({ jenis: "order_hitung", dokumen: o.dokumen, nomor: o.nomor })} aria-label={`Hitung lagi ${o.nomor}`}>Hitung lagi</Button>}</span><span className="fi-tnum" style={{ whiteSpace: "nowrap" }}>{o.teks}</span></li>))}</ul></section>}
                {lain ? <GudangLain no={no} petugas={petugas} /> : <div><Button onClick={() => setLain(true)}>Cek gudang lain</Button></div>}
            </div>
            {aksi?.jenis === "tahan" && <FormTahan barang={b} onTutup={() => setAksi(null)} onJadi={() => selesai(`${b.nama} ditahan.`)} />}
            {aksi && aksi.jenis !== "tahan" && <FormAlasan aksi={aksi} onTutup={() => setAksi(null)} onJadi={selesai} />}
        </Section>
    );
}
function GudangLain({ no, petugas }: { no: string; petugas: boolean }) {
    const [load, ulang] = useLoad(useCallback(() => muat<{ ada: boolean; gudang: { nama: string; teks: string }[] }>({ bagian: "gudang", no }), [no])), d = load.data;
    if (!d) return <Tunggu load={load} ulang={ulang} label="Gudang lain" />;
    if (!d.ada) return <p role="status">Gudang lain juga kosong.</p>;
    return petugas ? <section aria-label="Gudang lain"><h3 className="fi-label">Gudang lain</h3><DaftarNilai items={d.gudang.map((g) => ({ key: g.nama, nama: g.nama, nilai: g.teks }))} /></section> : <p role="status">Ada stok di gudang lain. Pemindahannya diputuskan petugas gudang.</p>;
}
function FormTahan({ barang, onTutup, onJadi }: { barang: BarisStok; onTutup: () => void; onJadi: () => void }) {
    const satuan = Object.keys(barang.rasio), [x, setX] = useState({ jenis: "", jumlah: "", satuan: satuan.length === 1 ? satuan[0] : "", alasan: "", sampai: "" }), n = angkaIsian(x.jumlah);
    const kurang = !x.jenis ? "Pilih sebabnya" : !n || n <= 0 ? "Isi jumlahnya" : !x.satuan ? "Pilih satuannya" : x.alasan.trim().length < 5 ? "Tulis alasannya (minimal 5 huruf)" : undefined;
    return (
        <ConfirmDialog open onClose={onTutup} title={`Tahan ${barang.nama}`} description="Barang yang ditahan tidak bisa dipesan sampai dilepas. Stok di Accurate tidak berubah." confirmLabel="Tahan barang" confirmDisabled={kurang}
            onConfirm={async () => { await tindak("tahan", { itemNo: barang.no, ...x, jumlah: n }); onJadi(); }}>
            <div className="grid gap-3">
                <FormField label="Sebab" required>{(a) => <select {...a} className="fi-input" value={x.jenis} onChange={(e) => setX({ ...x, jenis: e.target.value })}><option value="">Pilih sebab</option>{Object.entries(JENIS_TAHAN).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}</FormField>
                <div className="grid gap-3" style={{ gridTemplateColumns: "1fr 1fr" }}>
                    <FormField label="Jumlah" required>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="decimal" value={x.jumlah} onChange={(e) => setX({ ...x, jumlah: e.target.value })} />}</FormField>
                    <FormField label="Satuan" required>{(a) => <select {...a} className="fi-input" value={x.satuan} onChange={(e) => setX({ ...x, satuan: e.target.value })}><option value="">Pilih</option>{satuan.map((s) => <option key={s}>{s}</option>)}</select>}</FormField>
                </div>
                <FormField label="Alasan" required>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={300} value={x.alasan} onChange={(e) => setX({ ...x, alasan: e.target.value })} />}</FormField>
                <FormField label="Sampai tanggal" help="Kosong: sampai dilepas orang.">{(a) => <input {...a} type="date" className="fi-input" value={x.sampai} onChange={(e) => setX({ ...x, sampai: e.target.value })} />}</FormField>
            </div>
        </ConfirmDialog>
    );
}
function FormAlasan({ aksi, onTutup, onJadi }: { aksi: Exclude<Aksi, { jenis: "tahan" }>; onTutup: () => void; onJadi: (t: string) => void }) {
    const [alasan, setAlasan] = useState("");
    const [judul, isi, tombol, kabar] = aksi.jenis === "tahan_lepas" ? [`Lepas ${aksi.teks}?`, "Barangnya bisa dipesan lagi.", "Lepas", "Barang dilepas."]
        : aksi.jenis === "order_lepas" ? [`Order ${aksi.nomor} tidak jadi?`, "Semua barang di order itu berhenti mengurangi stok. Dokumennya sendiri tidak dibatalkan; tutup juga di Accurate atau Order Masuk.", "Lepas stoknya", `Order ${aksi.nomor} tidak lagi mengurangi stok.`]
            : [`Hitung lagi order ${aksi.nomor}?`, "Semua barang di order itu mengurangi stok lagi.", "Hitung lagi", `Order ${aksi.nomor} mengurangi stok lagi.`];
    return (
        <ConfirmDialog open onClose={onTutup} title={judul} description={isi} confirmLabel={tombol} confirmDisabled={alasan.trim().length < 5 ? "Tulis alasannya (minimal 5 huruf)" : undefined}
            onConfirm={async () => { await tindak(aksi.jenis, { alasan, ...(aksi.jenis === "tahan_lepas" ? { id: aksi.id } : { dokumen: aksi.dokumen }) }); onJadi(kabar); }}>
            <FormField label="Alasan" required>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={300} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}

/** Q1064: permintaan toko yang belum terpenuhi, sampai dipenuhi atau dibatalkan. */
function Kurang({ petugas, onKabar }: { petugas: boolean; onKabar: (t: string) => void }) {
    const [selesai, setSelesai] = useState(false), [tutup, setTutup] = useState<{ r: BarisKurang; status: "dipenuhi" | "batal" } | null>(null), [catatan, setCatatan] = useState("");
    const [load, ulang] = useLoad(useCallback(() => muat<{ rows: BarisKurang[]; peringatan: string | null }>({ bagian: "kurang", ...(selesai ? { selesai: "1" } : {}) }), [selesai])), rows = load.data?.rows, siap = rows?.filter((r) => r.cukup && r.status === "terbuka").length ?? 0;
    const mulai = (r: BarisKurang, status: "dipenuhi" | "batal") => { setTutup({ r, status }); setCatatan(""); };
    const lencana = (r: BarisKurang) => (r.status !== "terbuka" ? <StatusBadge tone={r.status === "batal" ? "neg" : "pos"}>{LABEL_STATUS[r.status]}</StatusBadge> : r.order === "difakturkan" ? <StatusBadge tone="pos">Sudah difakturkan</StatusBadge> : r.cukup ? <StatusBadge tone="pos">Stok sudah cukup</StatusBadge> : <StatusBadge tone="warn">Stok belum cukup</StatusBadge>);
    const aksi = (r: BarisKurang) => (r.bolehTutup ? <span className="fi-btnrow"><Button onClick={() => mulai(r, "dipenuhi")} aria-label={`${r.nama} untuk ${r.toko} sudah dipenuhi`}>Sudah dipenuhi</Button><Button variant="tertiary" onClick={() => mulai(r, "batal")} aria-label={`Batalkan ${r.nama} untuk ${r.toko}`}>Batal</Button></span> : null);
    const cara = (r: BarisKurang) => <>{r.pilihan}{r.ganti && <>: <Nama>{r.ganti}</Nama></>}{r.status === "terbuka" && r.cukup && <span className="fi-small" style={{ display: "block" }}>{r.order === "berjalan" ? "Ordernya sudah ada" : r.order === "periksa" ? "Periksa ordernya dulu" : "Perlu order baru"}</span>}{r.catatan && <span className="fi-small fi-muted" style={{ display: "block", overflowWrap: "anywhere" }}>{r.catatan}{r.ditutup ? `. ${r.ditutup}` : ""}</span>}</>;
    return (
        <>
            <div className="fi-segs" role="group" aria-label="Status"><button type="button" aria-pressed={!selesai} onClick={() => setSelesai(false)}>Menunggu</button><button type="button" aria-pressed={selesai} onClick={() => setSelesai(true)}>Selesai, 30 hari terakhir</button></div>
            <Tunggu load={load} ulang={ulang} label="Barang kurang" />
            {!selesai && load.data?.peringatan && <MessageStrip tone="warn">{load.data.peringatan}</MessageStrip>}
            {siap > 0 && <MessageStrip tone="info">{siap} permintaan sekarang bisa dipenuhi. {petugas ? "Hubungi Sales atau tokonya; buat order hanya untuk yang perlu order baru." : "Tawarkan lagi ke tokonya."}</MessageStrip>}
            {rows && <ResponsiveTable<BarisKurang> title={selesai ? "Selesai" : "Menunggu"} count={rows.length} rows={rows} rowKey={(r) => String(r.id)} empty={{ title: selesai ? "Belum ada yang selesai" : "Tidak ada permintaan yang menunggu", message: "Kekurangan tercatat dari formulir order saat stoknya tidak cukup." }}
                columns={[{ key: "barang", header: "Barang", cell: (r) => <><Nama>{r.nama}</Nama><span className="fi-codes">{r.itemNo}{r.divisi ? `, ${r.divisi}` : ""}</span></> }, { key: "toko", header: "Toko", cell: (r) => <><Nama>{r.toko}</Nama><span className="fi-codes">{waktuWita(r.pada)}, <Nama>{r.oleh}</Nama></span></> },
                    { key: "kurang", header: "Kurang", align: "end", cell: (r) => <><b className="fi-tnum">{r.kurang}</b><span className="fi-codes">dari {r.pesan}</span></> }, { key: "cara", header: "Penyelesaian", cell: cara },
                    { key: "status", header: "Status", cell: (r) => <>{lencana(r)}{r.status === "terbuka" && r.bisa && <span className="fi-codes">bisa dipesan {r.bisa}</span>}</> }, ...(selesai ? [] : [{ key: "aksi", header: "Tindakan", align: "end" as const, cell: aksi }])]}
                mobileItem={(r) => <BarisPonsel doc={r.itemNo} amount={`Kurang ${r.kurang}`} title={r.nama} meta={<><Nama>{r.toko}</Nama>. {cara(r)}</>} badge={lencana(r)} aksi={selesai ? undefined : aksi(r)} />} />}
            {tutup && <ConfirmDialog open onClose={() => setTutup(null)} tone={tutup.status === "batal" ? "negative" : "primary"} title={tutup.status === "dipenuhi" ? `${tutup.r.nama} sudah dipenuhi?` : `Batalkan ${tutup.r.nama}?`}
                description={tutup.status === "dipenuhi" ? "Permintaan ini selesai. Order susulannya dibuat sendiri di formulir order." : "Permintaan ini dihitung sebagai penjualan yang hilang."} facts={[["Toko", tutup.r.toko], ["Kurang", tutup.r.kurang]]} confirmLabel={tutup.status === "dipenuhi" ? "Sudah dipenuhi" : "Batalkan permintaan"}
                confirmDisabled={tutup.status === "batal" && catatan.trim().length < 5 ? "Tulis alasannya (minimal 5 huruf)" : undefined} onConfirm={async () => { await tindak("kurang_tutup", { id: tutup.r.id, status: tutup.status, catatan }); setTutup(null); ulang(); onKabar(`Permintaan ${tutup.r.nama} ditutup.`); }}>
                <FormField label={tutup.status === "batal" ? "Alasan" : "Catatan"} required={tutup.status === "batal"}>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={300} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
            </ConfirmDialog>}
        </>
    );
}

/** Q326, Q1023: perkiraan untuk ditindaklanjuti, bukan angka penjualan. */
function Hilang() {
    const [load, ulang] = useLoad(useCallback(() => muat<{ rows: BarisHilang[]; sejak: string | null }>({ bagian: "hilang" }), [])), d = load.data;
    const hari = (r: BarisHilang) => (r.hari ? `${r.hari} hari${r.kini ? ", masih kosong" : ""}` : "Tidak kosong");
    return (
        <>
            <Tunggu load={load} ulang={ulang} label="Penjualan hilang" />
            {d && <MessageStrip tone="info">Perkiraan 30 hari terakhir: lama barang kosong dikali rata-rata terjual per hari. Batal di order adalah permintaan toko yang dibatalkan. Keduanya bisa penjualan yang sama, jadi jangan dijumlahkan.{d.sejak ? ` Barang kosong dicatat sejak ${tanggalWita(d.sejak)}.` : ""}</MessageStrip>}
            {d && <ResponsiveTable<BarisHilang> title="Penjualan yang mungkin hilang" count={d.rows.length} rows={d.rows} rowKey={(r) => r.itemNo} empty={{ title: "Belum ada perkiraan", message: "Muncul sesudah ada barang laku yang kosong minimal satu hari, atau permintaan yang dibatalkan karena stok." }}
                columns={[{ key: "barang", header: "Barang", cell: (r) => <><Link href={`/stok?barang=${encodeURIComponent(r.itemNo)}`}><Nama>{r.nama}</Nama></Link><span className="fi-codes">{r.itemNo}{r.divisi ? `, ${r.divisi}` : ""}</span></> }, { key: "hari", header: "Kosong", cell: hari },
                    { key: "kira", header: "Perkiraan hilang", align: "end", cell: (r) => <><b className="fi-tnum">{r.perkiraanRp ? rupiah(r.perkiraanRp) : "0"}</b><span className="fi-codes">{r.perkiraan}</span></> }, { key: "batal", header: "Batal di order", align: "end", cell: (r) => <><span className="fi-tnum">{r.catatanRp ? rupiah(r.catatanRp) : r.catatan ? "Tanpa harga" : "0"}</span><span className="fi-codes">{r.catatan}</span></> }]}
                mobileItem={(r) => <ListItem doc={r.itemNo} amount={rupiah(Math.max(r.perkiraanRp, r.catatanRp))} title={r.nama} meta={[hari(r), r.perkiraan && `perkiraan ${r.perkiraan}`, r.catatan && `batal di order ${r.catatan}`].filter(Boolean).join(", ")} />} />}
        </>
    );
}

function SoLamaDaftar() {
    const [load, ulang] = useLoad(useCallback(() => muat<{ rows: SoLama[] }>({ bagian: "so_lama" }), [])), rows = load.data?.rows;
    const kirim = (r: SoLama) => (r.terkirim > 0 ? `${Math.round(r.terkirim)}% sudah difakturkan` : "Belum difakturkan");
    return (
        <>
            <Tunggu load={load} ulang={ulang} label="Sales Order lama" />
            {rows && <MessageStrip tone="info">Sales Order ini masih terbuka di Accurate, tetapi lewat {MASA_HARI} hari sehingga tidak lagi mengurangi stok. Bila memang tidak jadi, tutup di Accurate.</MessageStrip>}
            {rows && <ResponsiveTable<SoLama> title="Masih terbuka di Accurate" count={rows.length} rows={rows} rowKey={(r) => String(r.id)} empty={{ title: "Tidak ada Sales Order lama yang terbuka" }}
                columns={[{ key: "nomor", header: "Sales Order", cell: (r) => <>{r.nomor}<span className="fi-codes">{r.divisi}</span></> }, { key: "tanggal", header: "Tanggal", cell: (r) => tanggalWita(r.tanggal) }, { key: "toko", header: "Toko", cell: (r) => <Nama>{r.toko}</Nama> }, { key: "kirim", header: "Faktur", cell: kirim }]}
                mobileItem={(r) => <ListItem doc={r.nomor} title={r.toko} meta={`${tanggalWita(r.tanggal)}, ${r.divisi}`} badge={<StatusBadge tone={r.terkirim > 0 ? "warn" : "neu"}>{kirim(r)}</StatusBadge>} />} />}
        </>
    );
}
