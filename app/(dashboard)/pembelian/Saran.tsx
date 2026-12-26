/*
 * Tujuan: Saran beli satu divisi (owner Q98, Q444-Q449, Q453-Q455): sistem mengusulkan, petugas mengubah jumlahnya, lalu mencatatnya sebagai pesanan atau mengunduhnya untuk portal principal.
 * Caller: ./Pembelian. Dependensi: GET /api/pembelian?bagian=saran|pilihan, lib/pembelian/aturan (penuhiMinimum, bagiAnggaran). Main Functions: Saran (default). Side Effects: HTTP; unduhan berkas.
 */
"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { Isian, useIsian, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, angkaIsian, keIsian, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Column } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { rupiah } from "@/lib/laporan-harian/ui";
import { BAWAAN, MAKS_BARIS, bagiAnggaran, cukupHari, penuhiMinimum, type BarisPilih, type CaraAnggaran } from "@/lib/pembelian/aturan";
import type { BarisSaran, HasilSaranBeli, KeadaanSaran } from "@/lib/pembelian/saran";
import { angka, persen, satuanBesar, tulisJumlah, unduhExcel, useBeli, type Dasar, type Draf, type PilihanBeli } from "./bersama";

const KEADAAN: Record<KeadaanSaran, string> = { beli: "Perlu dibeli", periksa: "Perlu diperiksa", cukup: "Masih cukup", berhenti: "Tidak dibeli lagi" };
/** Jumlah yang diubah petugas (teks isiannya, per kode barang) dan pemasok yang dipilih, untuk satu divisi. */
export type IsianSaran = { divisi: string; ubah: Record<string, string>; pemasok: string };
export const SARAN_KOSONG: IsianSaran = { divisi: "", ubah: {}, pemasok: "" };
/** Pilihan pemasok untuk barang yang belum pernah ada di LPB. */
const TANPA_PEMASOK = "-";
type Simpan = { isian: IsianSaran; onIsian: Dispatch<SetStateAction<IsianSaran>> };
export default function Saran({ hak, jaga, divisi, isian, onIsian, onDivisi, onPesan }: Dasar & Simpan & { divisi: string; onDivisi: (d: string) => void; onPesan: (d: Draf) => void }) {
    const [load, ulang] = useBeli<PilihanBeli>({ bagian: "pilihan" }), d = load.data;
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Daftar divisi" />
            {d && <div style={{ maxWidth: 320 }}><FormField label="Divisi" required>{(a) => <select {...a} className="fi-input" value={d.divisi.includes(divisi) ? divisi : ""} onChange={(e) => onDivisi(e.target.value)}><option value="">Pilih divisi</option>{d.divisi.map((x) => <option key={x}>{x}</option>)}</select>}</FormField></div>}
            {d && (d.divisi.includes(divisi) ? <Isi key={divisi} divisi={divisi} isian={isian.divisi === divisi ? isian : { ...SARAN_KOSONG, divisi }} onIsian={onIsian} harga={hak.harga} catat={hak.catat} jaga={jaga} onPesan={onPesan} /> : <EmptyState title="Pilih divisi yang akan dibeli" message="Sarannya dihitung dari stok sekarang, penjualan 90 hari terakhir, order pelanggan, dan barang yang masih dalam perjalanan." />)}
        </div>
    );
}

const sel = (r: BarisSaran, jumlah: number) => (jumlah / r.satuan.isi);
function Isi({ divisi, isian, onIsian, harga, catat, jaga, onPesan }: Simpan & { divisi: string; harga: boolean; catat: boolean; jaga: Jaga; onPesan: (d: Draf) => void }) {
    const [load, ulang] = useBeli<HasilSaranBeli>({ bagian: "saran", divisi }), d = load.data, { ubah, pemasok } = isian, [keadaan, setKeadaan] = useState<KeadaanSaran | "" | "pesan" | "berlebih">("beli"), [cari, setCari] = useState(""), [anggaran, setAnggaran] = useState(""), [cara, setCara] = useState<CaraAnggaran>("kosong"), [ket, setKet] = useState<{ ok: boolean; teks: string } | null>(null);
    const ganti = (f: (s: IsianSaran) => Partial<IsianSaran>) => onIsian((s) => { const kini = s.divisi === divisi ? s : { ...SARAN_KOSONG, divisi }; return { ...kini, ...f(kini) }; });
    useIsian(jaga, Object.keys(ubah).length > 0);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Saran beli" />;
    /** null = isiannya bukan angka. */
    const jumlah = (r: BarisSaran) => { const t = ubah[r.no]; if (t === undefined) return r.saran; if (!t.trim()) return 0; const n = angkaIsian(t); return n === null || n < 0 ? null : Math.round(n * r.satuan.isi * 1e4) / 1e4; };
    const daftar = [...new Set(d.rows.map((r) => r.pemasok).filter(Boolean))].sort(), tanpa = d.rows.filter((r) => !r.pemasok).length, milik = d.rows.filter((r) => !pemasok || r.pemasok === (pemasok === TANPA_PEMASOK ? "" : pemasok)), q = cari.trim().toLowerCase();
    // Yang jumlahnya diubah tetap tampil walau keadaannya tidak dipilih. Yang ikut terpesan tetapi tidak tampil disebutkan jumlahnya di bawah tabel.
    const rows = milik.filter((r) => (!keadaan || (keadaan === "pesan" && (jumlah(r) !== 0 || Object.hasOwn(ubah, r.no))) || (keadaan === "berlebih" && r.berlebih > 0) || r.keadaan === keadaan || (jumlah(r) !== r.saran && jumlah(r) !== 0)) && (!q || r.nama.toLowerCase().includes(q) || r.no.toLowerCase().includes(q)));
    const isi = milik.flatMap((r) => { const n = jumlah(r); return n ? [{ r, n }] : []; }), salah = milik.filter((r) => jumlah(r) === null), nilai = isi.reduce((n, x) => n + x.n * (x.r.harga ?? 0), 0), tanpaHarga = isi.filter((x) => x.r.harga === null).length, dari = [...new Set(isi.map((x) => x.r.pemasok).filter(Boolean))], tampak = new Set(rows), sembunyi = isi.filter((x) => !tampak.has(x.r)).length, belumPernah = isi.filter((x) => !x.r.pemasok).length, lebih = milik.filter((r) => r.berlebih > 0), minimum = d.minimum.find((m) => m.pemasok === (pemasok || (dari.length === 1 ? dari[0] : "")));
    const draf = (): Draf => ({ divisi, pemasok: dari.length === 1 ? dari[0] : "", baris: isi.map(({ r, n }) => ({ itemNo: r.no, sementaraId: null, kodePrincipal: r.kodePrincipal, nama: r.nama, rasio: r.rasio, jumlah: n, saran: r.saran, harga: r.harga })) });
    const pakai = (h: Map<string, number>, t: string) => {
        ganti((s) => { const x = { ...s.ubah }; for (const r of milik) { const n = h.get(r.no); if (n === r.saran) delete x[r.no]; else if (n !== undefined) x[r.no] = n ? keIsian(sel(r, n)) : ""; } return { ubah: x }; });
        setKet({ ok: true, teks: t });
    };
    const pilih = (boleh: (r: BarisSaran) => boolean = () => true): BarisPilih[] => milik.filter((r) => r.keadaan !== "berhenti" && boleh(r)).map((r) => ({ itemNo: r.no, jumlah: jumlah(r) ?? 0, kelipatan: r.kelipatan, harga: r.harga, perHari: r.perHari, punya: r.punya, kurangOrder: r.kurangOrder, margin: r.margin }));
    function terapkanAnggaran() { const uang = angkaIsian(anggaran); if (!uang) { setKet({ ok: false, teks: "Isi anggarannya dalam rupiah." }); return; } pakai(bagiAnggaran(pilih(), uang, cara), `Jumlah disesuaikan dengan anggaran ${rupiah(uang)}. Order pelanggan yang kurang tetap didahulukan.`); }
    /** Hanya dari barang pemasok yang minimumnya berlaku, ditambah yang memang sudah akan dipesan. */
    function terapkanMinimum(dari: string, n: number) { const h = penuhiMinimum(pilih((r) => r.pemasok === dari || Boolean(jumlah(r))), n); if (h) pakai(h, `Jumlah ditambah sampai minimum ${rupiah(n)}, dari barang yang paling cepat habis.`); else setKet({ ok: false, teks: `Minimum ${rupiah(n)} tidak tercapai tanpa membuat stok cukup lebih dari ${BAWAAN.lebih} hari.` }); }
    const kurang = salah.length ? `Jumlah ${salah[0].nama} bukan angka` : !isi.length ? "Belum ada barang yang dipesan" : undefined, banyak = kurang ?? (dari.length > 1 ? "Barangnya dari beberapa pemasok, pilih satu pemasok dulu" : isi.length > MAKS_BARIS ? `Paling banyak ${MAKS_BARIS} barang dalam satu pesanan` : undefined);
    const pesan = ({ r }: { r: BarisSaran }) => <Jumlah r={r} nilai={ubah[r.no] ?? (r.saran ? keIsian(sel(r, r.saran)) : "")} jumlah={jumlah(r)} onUbah={(t) => ganti((s) => ({ ubah: { ...s.ubah, [r.no]: t } }))} />;
    const kolom: Column<BarisSaran>[] = [
        { key: "nama", header: "Barang", cell: (r) => <><span>{r.nama} <span className="fi-kode">{r.no}</span></span><Tanda r={r} /></> },
        { key: "stok", header: "Stok", align: "end", cell: (r) => r.stok ?? "Belum terbaca" }, { key: "habis", header: "Cukup untuk", align: "end", cell: (r) => (r.habisHari === null ? "-" : `${angka(r.habisHari)} hari`) },
        { key: "jalan", header: "Dalam perjalanan", align: "end", cell: (r) => r.perjalanan || "-" }, { key: "butuh", header: "Sasaran stok", align: "end", cell: (r) => r.kebutuhan }, { key: "pesan", header: "Pesan", align: "end", cell: (r) => pesan({ r }) },
        ...(harga ? [{ key: "nilai", header: "Nilai", align: "end" as const, cell: (r: BarisSaran) => { const n = jumlah(r); return !n ? "-" : r.harga === null ? "Harga belum ada" : rupiah(n * r.harga); } }] : [])];
    return <>
        {d.peringatan && <MessageStrip tone="warn" title="Order berjalan belum lengkap.">{d.peringatan}</MessageStrip>}
        {!d.adaPesanan && <MessageStrip tone="warn" title={`Belum ada pesanan ${divisi} yang dicatat.`}>Barang yang sudah dipesan tetapi belum datang belum terhitung. Catat dulu pesanan yang masih ditunggu, supaya tidak terbeli dua kali.</MessageStrip>}
        <Section title={`Saran beli ${divisi}`} subtitle="Perkiraan penjualan per barang bisa meleset sekitar 40%. Periksa jumlahnya sebelum dipesan.">
            <div className="fi-sect-in grid gap-3">
                <Isian>
                    <FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={keadaan} onChange={(e) => setKeadaan(e.target.value as typeof keadaan)}>{(Object.keys(KEADAAN) as KeadaanSaran[]).map((k) => <option key={k} value={k}>{KEADAAN[k]} ({milik.filter((r) => r.keadaan === k).length})</option>)}<option value="pesan">Yang akan dipesan ({isi.length})</option><option value="berlebih">Stok berlebih ({lebih.length})</option><option value="">Semua ({milik.length})</option></select>}</FormField>
                    {daftar.length > 1 && <FormField label="Pemasok" help="Satu pesanan untuk satu pemasok.">{(a) => <select {...a} className="fi-input" value={pemasok} onChange={(e) => { const x = e.target.value; ganti(() => ({ pemasok: x })); }}><option value="">Semua pemasok</option>{daftar.map((x) => <option key={x}>{x}</option>)}{tanpa > 0 && <option value={TANPA_PEMASOK}>Belum pernah ada LPB ({tanpa})</option>}</select>}</FormField>}
                    <FormField label="Cari barang">{(a) => <input {...a} type="search" autoComplete="off" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
                </Isian>
                {keadaan === "berlebih" && lebih.length > 0 && <MessageStrip tone="info" title={`Stok ${lebih.length} barang cukup lebih dari ${BAWAAN.berlebih} hari.`}>{harga && `Kelebihannya senilai ${rupiah(lebih.reduce((n, r) => n + r.berlebih * (r.harga ?? 0), 0))}. `}Bicarakan retur, tukar barang, atau program dengan principal.</MessageStrip>}
                {harga && <details><summary className="fi-link">Sesuaikan dengan anggaran</summary><div className="grid gap-3" style={{ paddingTop: 8 }}>
                    <Isian><FormField label="Anggaran (Rp)" help="Sebelum PPN.">{(a) => <input {...a} inputMode="numeric" autoComplete="off" className="fi-input fi-tnum" value={anggaran} onChange={(e) => setAnggaran(e.target.value)} />}</FormField>
                        <FormField label="Yang didahulukan">{(a) => <select {...a} className="fi-input" value={cara} onChange={(e) => setCara(e.target.value as CaraAnggaran)}><option value="kosong">Yang paling cepat habis</option><option value="margin">Yang marginnya paling besar</option></select>}</FormField></Isian>
                    <div className="fi-btnrow"><Button onClick={terapkanAnggaran}>Sesuaikan jumlah</Button></div></div></details>}
                {ket && <MessageStrip tone={ket.ok ? "info" : "neg"} onClose={() => setKet(null)}>{ket.teks}</MessageStrip>}
                {harga && minimum && isi.length > 0 && nilai < minimum.nilai && <MessageStrip tone="warn" title={`Belum mencapai minimum pesanan ${rupiah(minimum.nilai)}.`}>Kurang {rupiah(minimum.nilai - nilai)}. <span className="fi-btnrow"><Button onClick={() => terapkanMinimum(minimum.pemasok, minimum.nilai)}>Tambah barang yang paling cepat habis</Button></span></MessageStrip>}
            </div>
            <Tabel rows={rows} kunci={`${keadaan}|${pemasok}|${q}`} kolom={kolom} load={load} ulang={ulang} bulan={d.bulan} pesan={pesan} kosong={q || pemasok || keadaan !== "beli" ? "Coba pilihan lain." : "Stok dan barang yang dalam perjalanan sudah mencapai sasarannya."} />
            <div className="fi-sect-in grid gap-2">
                <p role="status"><b>{isi.length} barang dipesan</b>{harga && `, ${rupiah(nilai)} sebelum PPN`}{harga && tanpaHarga > 0 && `. ${tanpaHarga} barang belum punya harga beli, jadi belum ikut dihitung`}{dari.length === 1 && belumPernah > 0 && `. ${belumPernah} barang belum pernah ada di LPB, pastikan ${dari[0]} memang menjualnya`}</p>
                {sembunyi > 0 && <p>{sembunyi} di antaranya tidak tampil dengan pilihan di atas. <button type="button" className="fi-link" onClick={() => { setKeadaan("pesan"); setCari(""); }}>Tampilkan yang akan dipesan</button></p>}
                <div className="fi-btnrow">{catat && <Button variant="primary" disabled={Boolean(banyak)} disabledReason={banyak} onClick={() => onPesan(draf())}>Catat sebagai pesanan</Button>}
                    <Button disabled={Boolean(kurang)} disabledReason={kurang} onClick={() => void unduhExcel(`Pesanan ${divisi} ${dari.length === 1 ? dari[0] : ""}`.trim(), draf().baris, harga)}>Unduh Excel</Button>
                    {Object.keys(ubah).length > 0 && <Button variant="tertiary" onClick={() => { ganti(() => ({ ubah: {} })); setKet(null); }}>Kembalikan ke saran</Button>}</div>
            </div>
        </Section>
    </>;
}
function Tabel({ rows, kunci, kolom, load, ulang, bulan, pesan, kosong }: { rows: BarisSaran[]; bulan: string[]; kunci: string; kolom: Column<BarisSaran>[]; load: { status: "memuat" | "siap" | "galat"; error?: string }; ulang: () => void; pesan: (p: { r: BarisSaran }) => React.ReactNode; kosong: string }) {
    const s = useSebagian(rows, kunci);
    return <><ResponsiveTable title="Barang" count={rows.length} rows={s.tampil} rowKey={(r) => r.no} status={load.status} error={load.error} onRetry={ulang} columns={kolom} rincian={{ isi: (r) => <Rincian r={r} bulan={bulan} />, nama: (r) => r.nama }}
        mobileItem={(r) => <div className="grid gap-2"><ListItem doc={r.no} title={r.nama} amount={r.stok === null ? "Stok belum terbaca" : `Stok ${r.stok}`} meta={[r.habisHari !== null && `cukup ${angka(r.habisHari)} hari`, r.perjalanan && `${r.perjalanan} dalam perjalanan`, `sasaran ${r.kebutuhan}`].filter(Boolean).join(", ")} badge={<Tanda r={r} />} /><div style={{ padding: "0 12px 8px" }}>{pesan({ r })}</div></div>}
        empty={{ title: "Tidak ada barang yang sesuai", message: kosong }} />{s.lagi}</>;
}
function Jumlah({ r, nilai, jumlah, onUbah }: { r: BarisSaran; nilai: string; jumlah: number | null; onUbah: (t: string) => void }) {
    const cukup = jumlah ? cukupHari(r.punya + jumlah, r.perHari) : null, bulat = jumlah === null || Number.isInteger(Math.round((jumlah / r.kelipatan) * 1e4) / 1e4), kecil = Object.entries(r.rasio).find(([, x]) => x === 1)?.[0] ?? "";
    return (
        <span className="grid gap-1" style={{ justifyItems: "end" }}>
            <label className="flex items-center gap-2"><input className="fi-input fi-tnum" style={{ width: 84, textAlign: "right" }} inputMode="decimal" autoComplete="off" placeholder="0" aria-label={`Pesan ${r.nama}${r.satuan.nama ? `, ${r.satuan.nama}` : ""}`} aria-invalid={jumlah === null ? true : undefined} disabled={r.keadaan === "berhenti"} value={nilai} onChange={(e) => onUbah(e.target.value)} /><span className="fi-small">{r.satuan.nama}</span></label>
            {jumlah === null ? <span className="fi-small" style={{ color: "var(--neg)" }}>Isi dengan angka</span> : !bulat && <span className="fi-small" style={{ color: "var(--warn)" }}>Kelipatan pesan {angka(r.kelipatan, 4)} {kecil}</span>}
            {cukup !== null && <span className="fi-small fi-muted" style={cukup > BAWAAN.lebih ? { color: "var(--warn)" } : undefined}>menjadi cukup {angka(cukup)} hari</span>}
        </span>
    );
}
function Tanda({ r }: { r: BarisSaran }) {
    const t = [r.habisHari === 0 && r.keadaan !== "berhenti" && <StatusBadge key="k" tone="neg">Kosong</StatusBadge>, r.kurangOrder && <StatusBadge key="o" tone="neg">Kurang untuk order pelanggan</StatusBadge>, r.berlebih > 0 && <StatusBadge key="m" tone="warn">Berlebih {tulisJumlah(r.berlebih, r.rasio)}</StatusBadge>].filter(Boolean);
    return t.length || r.alasan ? <span className="flex flex-wrap items-center gap-1">{t}{r.alasan && <span className="fi-small fi-muted">{r.alasan}</span>}</span> : null;
}
const namaBulan = (b: string) => new Date(`${b}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "short", timeZone: "UTC" });
function Rincian({ r, bulan }: { r: BarisSaran; bulan: string[] }) {
    const kecil = Object.entries(r.rasio).find(([, x]) => x === 1)?.[0] ?? "", b = satuanBesar(r.rasio), ada = (k: string, v: string): [string, string][] => (v ? [[k, v]] : []);
    return <><div className="fi-small" style={{ paddingBottom: 8 }}><b>Terjual tiap bulan{b.nama && ` (${b.nama})`}</b>
        {r.terjual.length === 0 ? <p>Tidak ada penjualan sejak {namaBulan(bulan[0])}.</p> : <dl className="flex flex-wrap" style={{ columnGap: 20, rowGap: 4 }}>{bulan.map((x, i) => <div key={x}><dt className="fi-muted">{namaBulan(x)}{i === bulan.length - 1 && " (berjalan)"}</dt><dd className="fi-tnum">{angka(r.terjual[i] / b.isi, 1)}</dd></div>)}</dl>}</div>
        <KeyValues items={[["Perkiraan terjual sehari", `${angka(r.perHari, 2)} ${kecil}`.trim()], ...ada("Memakai penjualan barang pembanding", r.banding ?? ""), ...ada("Order pelanggan yang belum difakturkan", r.dipesan), ...ada("Ditahan, bermasalah, atau lewat tanggal", r.ditahan),
        ["Sasaran stok", `${r.kebutuhanHari + (r.kirimHari ?? BAWAAN.kirim) + r.pengamanHari} hari: pesan tiap ${r.kebutuhanHari} hari, lama kirim ${r.kirimHari ?? `${BAWAAN.kirim} hari (anggapan, belum diketahui)`}${r.kirimHari === null ? "" : " hari"}, stok pengaman ${r.pengamanHari} hari`], ...ada("Kosong sebelum pesanan ini datang", r.kosong ? `${r.kosong.hari} hari, kira-kira ${r.kosong.teks}` : ""), ["Pemasok", r.pemasok || "Belum pernah ada LPB"],
        ...(r.harga === null ? [] : [[`Harga beli terakhir per ${b.nama || "satuan"}`, rupiah(r.harga * b.isi)], ["Margin sebelum promo", persen(r.margin)]] as [string, string][])]} /></>;
}
