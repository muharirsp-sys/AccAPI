/*
 * Tujuan: Tutup Buku, bagian Cocokkan saldo (owner Q554, Q567-Q577): saldo akun Accurate dibanding rinciannya, yang berbeda satu per satu, dan penjelasannya. Penjelasan tidak menghapus selisih; begitu angkanya berubah, harus dijelaskan lagi.
 * Caller: ./TutupBuku. Dependensi: GET /api/tutup-buku?bagian=cocok, POST jelaskan, ./bersama. Main Functions: Cocok (default), Beda, Kas, FormJelas. Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useState } from "react";
import { DialogIsian, Isian } from "@/app/(dashboard)/gudang/bersama";
import { BarisPonsel } from "@/app/(dashboard)/pengiriman/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, DaftarNilai, EmptyState, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { PEMBULATAN, akhirBulan, jenisAkunTeks, namaMasa, rapi } from "@/lib/buku/aturan";
import type { BarisCocok, Catatan, JenisCocok, RekeningKas } from "@/lib/buku/cocok";
import type { isiCocok } from "@/lib/buku/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { IsianPanjang, angka, tindak, uang, useBuku, type Dasar, type Hak } from "./bersama";

type Isi = Awaited<ReturnType<typeof isiCocok>> & { hak: Hak; hariIni: string };
type Dijelaskan = { jenis: JenisCocok; kunci: string; nama: string; buku: number; rinci: number; catatan: Catatan | null };
const JUDUL: Record<"piutang" | "utang" | "persediaan", { judul: string; satuan: string; rinci: string; tautan: string; label: string }> = {
    piutang: { judul: "Toko yang saldonya berbeda", satuan: "toko", rinci: "Sisa faktur", tautan: "/pelunasan", label: "Buka Pelunasan" }, utang: { judul: "Pemasok yang saldonya berbeda", satuan: "pemasok", rinci: "Sisa faktur pembelian", tautan: "/kas-bank?bagian=bayar", label: "Buka Kas dan Bank" }, persediaan: { judul: "Selisih persediaan", satuan: "perhitungan", rinci: "Perkiraan dari stok", tautan: "/gudang", label: "Buka Gudang" },
};
const Tanda = ({ c, ya, beda }: { c: Catatan | null; ya: boolean; beda: boolean }) => (!beda ? <StatusBadge tone="pos">Sama</StatusBadge> : ya ? <StatusBadge tone="info">Sudah dijelaskan</StatusBadge> : <StatusBadge tone="warn">{c ? "Perlu dijelaskan lagi" : "Belum dijelaskan"}</StatusBadge>);
const Alasan = ({ c }: { c: Catatan | null }) => (c ? <span className="fi-small fi-muted">{c.sebab} ({c.pic}, selesai {tanggalWita(c.target)})</span> : null);
export default function Cocok({ masa, kabar, jaga }: Dasar) {
    const [load, ulang] = useBuku<Isi>({ bagian: "cocok", masa }), d = load.data, [di, setDi] = useState<Dijelaskan | null>(null), [lain, setLain] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pencocokan saldo" />;
    const { cocok, hak } = d, akhir = akhirBulan(masa), jelaskan = hak.catat ? setDi : undefined, tertutup = d.cocok.jumlah.filter((j) => Math.abs(j.selisih) < PEMBULATAN).length;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pencocokan saldo" />
            {!cocok.tanggal ? <Section title={`Saldo ${namaMasa(masa)}`}><EmptyState title="Belum pernah dibandingkan" message="Saldo akun dibaca dari Accurate setiap malam. Perbandingannya muncul sesudah pembacaan pertama." /></Section> : <>
                <Section title={`Saldo per ${tanggalWita(cocok.tanggal)}`} subtitle={`${angka(tertutup)} dari ${angka(cocok.jumlah.length)} saldo sama dengan rinciannya`}>
                    {cocok.tanggal > akhir && <div className="fi-sect-in"><MessageStrip tone="info" title={`Saldo ${tanggalWita(akhir)} tidak sempat tersalin.`}>Yang dipakai hari pertama sesudahnya, jadi transaksi di antaranya ikut terhitung.</MessageStrip></div>}
                    <ResponsiveTable title="Saldo dan rinciannya" rows={cocok.jumlah} rowKey={(r) => r.jenis} empty={{ title: "Belum ada" }}
                        columns={[{ key: "nama", header: "Akun", cell: (r) => r.nama }, { key: "buku", header: "Saldo Accurate", align: "end", cell: (r) => uang(r.buku) }, { key: "rinci", header: "Rinciannya", align: "end", cell: (r) => <>{uang(r.rinci)}<br /><span className="fi-small fi-muted">{RINCI[r.jenis]}</span></> }, { key: "selisih", header: "Selisih", align: "end", cell: (r) => <b>{uang(r.selisih)}</b> }]}
                        mobileItem={(r) => <ListItem nama={r.nama} amount={uang(r.selisih)} title={`Selisih. Accurate ${uang(r.buku)}`} meta={`${RINCI[r.jenis]} ${uang(r.rinci)}`} />} />
                </Section>
                {(["piutang", "utang", "persediaan"] as const).map((j) => { const rows = cocok.beda.filter((b) => b.jenis === j && (j !== "persediaan" || Math.abs(b.selisih) >= PEMBULATAN)); return rows.length > 0 && <Beda key={j} jenis={j} rows={rows} sebab={d.sebab} per={cocok.tanggal!} jelaskan={jelaskan} />; })}
            </>}
            <Kas d={d} jelaskan={jelaskan} />
            {d.lain.length > 0 && <Section title="Akun lain yang bersaldo" subtitle="Rinciannya belum ada di sini, jadi dicocokkan langsung di Accurate" actions={<Button variant="tertiary" aria-expanded={lain} onClick={() => setLain(!lain)}>{lain ? "Sembunyikan" : `Tampilkan ${angka(d.lain.length)} akun`}</Button>}>{lain && <div className="fi-sect-in"><DaftarNilai items={d.lain.map((a) => ({ key: a.akun, nama: `${a.akun} ${a.nama}`, ket: jenisAkunTeks(a.jenis), nilai: uang(a.saldo) }))} /></div>}</Section>}
            {di && <FormJelas r={di} bulan={masa} hariIni={d.hariIni} jaga={jaga} onTutup={() => setDi(null)} onJadi={() => { setDi(null); ulang(); kabar(`Selisih ${di.nama} sudah dijelaskan.`); }} />}
        </div>
    );
}
const RINCI: Record<JenisCocok, string> = { piutang: "jumlah sisa faktur", utang: "jumlah sisa faktur pembelian", persediaan: "stok dikali harga beli terakhir", kas: "saldo yang dikonfirmasi" };
/** Bagian selisih yang sudah diketahui sebabnya. */
function sebutSebab(jenis: keyof typeof JUDUL, s: Isi["sebab"], per: string): string | null {
    if (!s) return null;
    const { barang, jual, sejak } = s.tanpaHarga, m = s.mendatang.find((x) => x.jenis === jenis);
    if (jenis === "persediaan") return `Perkiraannya memakai harga beli terakhir, sedangkan Accurate memakai harga pokok, jadi selisih kecil wajar.${barang && sejak ? ` ${angka(barang)} barang yang ada stoknya belum datang lagi sejak ${tanggalWita(sejak)}, jadi harga belinya belum terbaca dan tidak ikut dihitung. Menurut harga jual nilainya sekitar ${uang(Math.round(jual))}.` : ""}`;
    return m ? `${angka(m.n)} ${jenis === "utang" ? "pembayaran" : "penerimaan"} bertanggal sesudah ${tanggalWita(per)}, seluruhnya ${uang(m.nilai)}. Sisa fakturnya sudah berkurang, sedangkan saldo akunnya baru berubah pada tanggal itu.` : null;
}
function Beda({ jenis, rows, sebab, per, jelaskan }: { jenis: keyof typeof JUDUL; rows: BarisCocok[]; sebab: Isi["sebab"]; per: string; jelaskan?: (r: Dijelaskan) => void }) {
    const J = JUDUL[jenis], tahu = sebutSebab(jenis, sebab, per), belum = rows.filter((r) => !r.dijelaskan).length, { tampil, lagi } = useSebagian(rows, jenis), tombol = (r: BarisCocok) => jelaskan && <Button variant={r.dijelaskan ? "tertiary" : "secondary"} onClick={() => jelaskan(r)}>{r.dijelaskan ? "Ubah penjelasan" : "Jelaskan"}</Button>;
    return (
        <Section title={J.judul} subtitle={belum ? `${angka(belum)} dari ${angka(rows.length)} belum dijelaskan` : `${angka(rows.length)} ${J.satuan}, semuanya sudah dijelaskan`} actions={<Link className="fi-btn fi-btn--tertiary" href={J.tautan}>{J.label}</Link>}>
            {tahu && <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>{tahu}</p>}
            <ResponsiveTable title={J.judul} count={rows.length} rows={tampil} rowKey={(r) => r.kunci} empty={{ title: "Belum ada" }}
                columns={[{ key: "nama", header: jenis === "piutang" ? "Toko" : jenis === "utang" ? "Nama pemasok" : "Nama", cell: (r) => <>{r.nama || r.kunci}{jenis === "piutang" && r.nama && <> <span className="fi-kode">{r.kunci}</span></>}{r.catatan && <><br /><Alasan c={r.catatan} /></>}</> }, { key: "buku", header: "Accurate", align: "end", secondary: true, cell: (r) => uang(r.buku) }, { key: "rinci", header: J.rinci, align: "end", secondary: true, cell: (r) => uang(r.rinci) }, { key: "selisih", header: "Selisih", align: "end", cell: (r) => <b>{uang(r.selisih)}</b> }, { key: "status", header: "Status", cell: (r) => <Tanda c={r.catatan} ya={r.dijelaskan} beda /> }, ...(jelaskan ? [{ key: "aksi", header: "Tindakan", cell: tombol }] : [])]}
                mobileItem={(r) => <BarisPonsel nama={r.nama || r.kunci} amount={uang(r.selisih)} title={`Accurate ${uang(r.buku)}, ${J.rinci.toLowerCase()} ${uang(r.rinci)}`} meta={<Alasan c={r.catatan} />} badge={<Tanda c={r.catatan} ya={r.dijelaskan} beda />} aksi={tombol(r)} />} />
            {lagi}
        </Section>
    );
}
function Kas({ d, jelaskan }: { d: Isi; jelaskan?: (r: Dijelaskan) => void }) {
    const selisih = (r: RekeningKas) => (r.buku === null || r.saldo === null ? null : rapi(r.buku - r.saldo)), beda = (r: RekeningKas) => { const s = selisih(r); return s !== null && Math.abs(s) >= PEMBULATAN; }, belum = d.kas.filter((r) => r.saldo === null).length;
    const tanda = (r: RekeningKas) => (r.saldo === null ? <StatusBadge tone="warn">Belum dikonfirmasi</StatusBadge> : r.buku === null ? <StatusBadge tone="neu">Saldo Accurate belum tersalin</StatusBadge> : <Tanda c={r.catatan} ya={r.dijelaskan} beda={beda(r)} />), tombol = (r: RekeningKas) => jelaskan && beda(r) && <Button variant={r.dijelaskan ? "tertiary" : "secondary"} onClick={() => jelaskan({ jenis: "kas", kunci: r.akun, nama: r.nama, buku: r.buku!, rinci: r.saldo!, catatan: r.catatan })}>{r.dijelaskan ? "Ubah penjelasan" : "Jelaskan"}</Button>;
    return (
        <Section title={`Kas dan bank per ${tanggalWita(d.tanggal)}`} subtitle={d.kas.length ? (belum ? `${angka(belum)} dari ${angka(d.kas.length)} belum dikonfirmasi` : "Semua saldonya sudah dikonfirmasi") : undefined} actions={d.kas.length ? <Link className="fi-btn fi-btn--tertiary" href="/kas-bank">Buka Kas dan Bank</Link> : undefined}>
            {!d.kas.length ? <EmptyState title="Belum ada rekening yang dihitung" message="Rekening dan kas muncul di sini sesudah saldonya terbaca dari Accurate." /> : <ResponsiveTable title="Kas dan bank" count={d.kas.length} rows={d.kas} rowKey={(r) => r.akun} empty={{ title: "Belum ada" }}
                columns={[{ key: "nama", header: "Nama rekening", cell: (r) => <>{r.nama} <span className="fi-kode">{r.akun}</span>{r.catatan && beda(r) && <><br /><Alasan c={r.catatan} /></>}</> }, { key: "buku", header: "Saldo Accurate", align: "end", secondary: true, cell: (r) => uang(r.buku) }, { key: "saldo", header: "Saldo dikonfirmasi", align: "end", secondary: true, cell: (r) => uang(r.saldo) }, { key: "selisih", header: "Selisih", align: "end", cell: (r) => <b>{uang(selisih(r))}</b> }, { key: "status", header: "Status", cell: tanda }, ...(jelaskan ? [{ key: "aksi", header: "Tindakan", cell: (r: RekeningKas) => tombol(r) || "-" }] : [])]}
                mobileItem={(r) => <BarisPonsel nama={r.nama} amount={uang(selisih(r))} title={`Accurate ${uang(r.buku)}, dikonfirmasi ${uang(r.saldo)}`} meta={beda(r) ? <Alasan c={r.catatan} /> : undefined} badge={tanda(r)} aksi={tombol(r) || undefined} />} />}
        </Section>
    );
}
function FormJelas({ r, bulan, hariIni, jaga, onTutup, onJadi }: { r: Dijelaskan; bulan: string; hariIni: string; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const c = r.catatan, semula = { sebab: c?.sebab ?? "", pic: c?.pic ?? "", target: c && c.target >= hariIni ? c.target : "", bukti: c?.bukti ?? "" }, [f, setF] = useState(semula), [id] = useState(() => crypto.randomUUID()), selisih = rapi(r.buku - r.rinci);
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title="Jelaskan selisih" description={r.nama} facts={[["Saldo Accurate", uang(r.buku)], ["Rinciannya", uang(r.rinci)], ["Selisih", uang(selisih)], ...(c ? [["Penjelasan sebelumnya", `${c.olehNama}, ${waktuWita(c.pada)}`] as [string, string]] : [])]} confirmLabel="Simpan penjelasan"
            confirmDisabled={!f.sebab.trim() ? "Tulis sebabnya" : !f.pic.trim() ? "Isi penanggung jawabnya" : !f.target || f.target < hariIni ? "Pilih target selesai mulai hari ini" : undefined} onConfirm={async () => { await tindak("jelaskan", { id, jenis: r.jenis, kunci: r.kunci, bulan, selisih, ...f }); onJadi(); }}>
            <IsianPanjang label="Sebab" required nilai={f.sebab} onUbah={(sebab) => setF({ ...f, sebab })} help="Penjelasan ini tidak mengubah saldo di Accurate." />
            <Isian>
                <FormField label="Penanggung jawab" required>{(a) => <input {...a} className="fi-input" maxLength={80} value={f.pic} onChange={(e) => setF({ ...f, pic: e.target.value })} />}</FormField>
                <FormField label="Target selesai" required>{(a) => <input {...a} type="date" min={hariIni} className="fi-input" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })} />}</FormField>
            </Isian>
            <FormField label="Bukti" help="Nomor dokumen atau tempat berkasnya. Boleh dikosongkan.">{(a) => <input {...a} className="fi-input" maxLength={500} value={f.bukti} onChange={(e) => setF({ ...f, bukti: e.target.value })} />}</FormField>
        </DialogIsian>
    );
}
