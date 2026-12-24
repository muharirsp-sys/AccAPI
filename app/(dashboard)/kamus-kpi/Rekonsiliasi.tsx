/*
 * Tujuan: Rekonsiliasi KPI satu bulan (P0.6, owner Q285, Q286, Q288, Q291-Q294, Q1164): jenis nilai penjualan yang dipisah, cakupan target, tiga sudut AO, pemeriksaan
 *   silang antar sumber, telusur sampai faktur atau retur, dan laporan yang dibekukan. Yang belum ada datanya tertulis "Belum dapat dinilai".
 * Caller: ./KamusKpi.tsx. Dependensi: GET|POST /api/kpi/rekonsiliasi, lib/kpi/nilai, components/fiori. Main Functions: Rekonsiliasi (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState, type ReactNode } from "react";
import { Button, EmptyState, ErrorState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { CATATAN_MIN } from "@/lib/kpi/kamus";
import { KOLOM_BANDING, bandingTerbitan, pemeriksaan, persenLengkap, turunan, type Beda, type NilaiPrincipal, type Periksa, type Rekonsiliasi as Data } from "@/lib/kpi/nilai";
import type { BarisTelusur, IsiTerbitan, JenisTelusur, Telusur, Terbitan } from "@/lib/kpi/db";
import { rupiah } from "@/lib/promo-ui";
import { hariIniWita, tanggalWita, waktuWita } from "@/lib/tampil";

const URL_ANGKA = "/api/kpi/rekonsiliasi", BELUM = "Belum dapat dinilai", BULAN_MAKS = 7;
const rp = (n: number | null) => (n === null ? BELUM : rupiah(Math.round(n))), angka = (n: number | null) => (n === null ? BELUM : n.toLocaleString("id-ID")), persen = (n: number | null) => (n === null ? "" : `${n.toLocaleString("id-ID")}%`), tumbuh = (n: number | null) => (n === null ? BELUM : `${n > 0 ? "+" : ""}${persen(n)}`);
const namaBulan = (p: string) => new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${p}-15T00:00:00Z`));
const daftarBulan = () => { const [y, m] = hariIniWita().split("-").map(Number); return Array.from({ length: BULAN_MAKS }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7)); };
const namaP = (b: Pick<NilaiPrincipal, "principal">) => b.principal || "Belum terbaca";
const HASIL: Record<Periksa["hasil"], { tone: Tone; label: string }> = { cocok: { tone: "pos", label: "Cocok" }, selisih: { tone: "warn", label: "Ada selisih" }, belum: { tone: "neu", label: BELUM } };
const GOLONGAN = { bertarget: "Bertarget", tanpaTarget: "Tanpa target", kantor: "Kantor" } as const;

type Langkah = { jenis: JenisTelusur; principal: string; sales?: string; toko?: string; judul: string };
type Jawaban = { data: Data | null; terbitan: Terbitan[]; bolehTerbit: boolean };

function PanelTelusur({ periode, sampai, awal, onTutup }: { periode: string; sampai: string; awal: Langkah; onTutup: () => void }) {
    const [jejak, setJejak] = useState([awal]), kini = jejak.at(-1)!;
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_ANGKA}?${new URLSearchParams({ periode, sampai, telusur: kini.jenis, principal: kini.principal, sales: kini.sales ?? "", toko: kini.toko ?? "" })}`, (j) => j as unknown as Telusur, "Rincian gagal dimuat."), [periode, sampai, kini]));
    const d = load.data, lanjut = (x: BarisTelusur): Langkah | null => kini.jenis === "sales" ? { ...kini, jenis: "toko", sales: x.kode, judul: x.nama } : kini.jenis === "toko" ? { ...kini, jenis: "faktur", toko: x.kode, judul: x.nama } : null;
    const nilaiPajak = kini.jenis === "retur" || kini.jenis === "tanpa_rincian" || kini.jenis === "nomor_ganda", dokumen = kini.jenis === "faktur" || (nilaiPajak && kini.jenis !== "retur");
    const nama = (x: BarisTelusur): ReactNode => { const l = lanjut(x); return l ? <Button variant="tertiary" aria-label={`Telusur ${x.nama}`} onClick={() => setJejak([...jejak, l])}>{x.nama}</Button> : <b>{x.nama}</b>; };
    return (
        <Section id="telusur" title={`Telusur: ${jejak.map((x) => x.judul).join(" / ")}`} subtitle={d ? `${angka(d.jumlah)} baris, ${rp(d.nilai)}${nilaiPajak ? " termasuk PPN" : " sebelum PPN"}` : undefined}
            actions={<>{jejak.length > 1 && <Button onClick={() => setJejak(jejak.slice(0, -1))}>Naik satu tingkat</Button>}<Button variant="tertiary" onClick={onTutup}>Tutup telusur</Button></>}>
            {d && d.jumlah > d.baris.length && <div className="fi-sect-in"><MessageStrip tone="info">Menampilkan {d.baris.length} nilai terbesar. Jumlah di atas dihitung dari semuanya.</MessageStrip></div>}
            <ResponsiveTable<BarisTelusur> title="Rincian" rows={d?.baris ?? []} rowKey={(x) => x.kode || "-"} status={load.status} error={load.error} onRetry={ulang} empty={{ title: "Tidak ada rincian untuk pilihan ini" }}
                columns={[{ key: "nama", header: dokumen || kini.jenis === "retur" ? "Dokumen" : "Nama", cell: (x) => <>{dokumen ? <a href={`/faktur?q=${encodeURIComponent(x.kode)}`} target="_blank" rel="noreferrer">{x.kode}</a> : nama(x)}<span className="fi-codes">{dokumen ? x.nama : x.kode}</span></> },
                    { key: "rincian", header: "Keterangan", secondary: true, cell: (x) => <>{x.rincian}{x.golongan && <> <StatusBadge tone={x.golongan === "bertarget" ? "pos" : "neu"}>{GOLONGAN[x.golongan]}</StatusBadge></>}</> },
                    { key: "nilai", header: nilaiPajak ? "Nilai termasuk PPN" : "Value", align: "end", cell: (x) => <span className="fi-tnum">{rp(x.nilai)}</span> }]}
                mobileItem={(x) => { const l = lanjut(x); return <ListItem {...(dokumen ? { doc: x.kode, title: x.nama } : { nama: x.nama })} amount={rp(x.nilai)} meta={x.rincian} {...(l ? { onClick: () => setJejak([...jejak, l]) } : dokumen ? { href: `/faktur?q=${encodeURIComponent(x.kode)}` } : {})} />; }} />
        </Section>
    );
}

function PanelTerbitan({ id, kini, onTutup }: { id: number; kini: Data; onTutup: () => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_ANGKA}?terbitan=${id}`, (j) => (j as unknown as { terbitan: IsiTerbitan }).terbitan, "Laporan gagal dimuat."), [id]));
    const t = load.data;
    if (!t) return load.status === "galat" ? <ErrorState title="Laporan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={4} label="Memuat laporan" />;
    const beda = bandingTerbitan(t.isi, kini), nilai = (b: Beda, n: number | null) => (b.kolom === "ao" || b.kolom === "ec" ? angka(n) : rp(n)), a = turunan(t.isi.total), belumSah = t.definisi.filter((x) => x.status !== "disahkan").length;
    return (
        <div className="grid gap-3" style={{ padding: "8px 0" }}>
            <KeyValues items={[["Value saat terbit", rp(t.isi.total.dpp)], ["Penjualan bersih saat terbit", rp(a.bersih)], ["Data sampai", tanggalWita(t.sampai)], ["Kelengkapan saat terbit", persen(persenLengkap(t.isi.kelengkapan)) || BELUM],
                ["Definisi yang dipakai", belumSah ? `${t.definisi.length} indikator, ${belumSah} belum disahkan` : `${t.definisi.length} indikator, semua disahkan`]]} />
            {t.catatan && <p className="fi-small" style={{ margin: 0 }}>Catatan: {t.catatan}</p>}
            <ResponsiveTable<Beda> title="Perubahan sejak terbit" count={beda.length} rows={beda} rowKey={(b) => `${b.principal}|${b.kolom}`} empty={{ title: "Belum ada angka yang berubah sejak laporan ini terbit" }}
                columns={[{ key: "p", header: "Principal", cell: (b) => <>{namaP(b)}<span className="fi-codes">{KOLOM_BANDING[b.kolom]}</span></> }, { key: "lama", header: "Saat terbit", align: "end", cell: (b) => <span className="fi-tnum">{nilai(b, b.lama)}</span> },
                    { key: "kini", header: "Sekarang", align: "end", cell: (b) => <span className="fi-tnum">{nilai(b, b.kini)}</span> }, { key: "beda", header: "Dampak", align: "end", cell: (b) => <span className="fi-tnum">{b.lama === null || b.kini === null ? BELUM : nilai(b, b.kini - b.lama)}</span> }]}
                mobileItem={(b) => <ListItem nama={namaP(b)} amount={nilai(b, b.kini)} title={KOLOM_BANDING[b.kolom]} meta={`Saat terbit ${nilai(b, b.lama)}`} />} />
            <span><Button onClick={onTutup}>Tutup laporan</Button></span>
        </div>
    );
}

export default function Rekonsiliasi() {
    const [bulan] = useState(daftarBulan), [periode, setPeriode] = useState(bulan[0]), [principal, setPrincipal] = useState("*");
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_ANGKA}?periode=${periode}`, (j) => j as unknown as Jawaban, "Rekonsiliasi gagal dimuat."), [periode]));
    const [telusur, setTelusur] = useState<Langkah | null>(null), [buka, setBuka] = useState<number | null>(null), [terbit, setTerbit] = useState(false), [kabar, setKabar] = useState("");
    const j = load.data, d = j?.data ?? null, b = d ? d.baris.find((x) => x.principal === principal) ?? d.total : null, semua = b === d?.total;
    const mulai = (jenis: JenisTelusur, p: string, judul: string) => { setTelusur({ jenis, principal: p, judul }); };
    const saring = (
        <div className="fi-formgrid">
            <FormField label="Bulan">{(a) => <select {...a} className="fi-input" value={periode} onChange={(e) => { setPeriode(e.target.value); setTelusur(null); setBuka(null); }}>{bulan.map((x) => <option key={x} value={x}>{namaBulan(x)}</option>)}</select>}</FormField>
            {d && <FormField label="Principal">{(a) => <select {...a} className="fi-input" value={semua ? "*" : principal} onChange={(e) => { setPrincipal(e.target.value); setTelusur(null); }}><option value="*">Semua principal</option>{d.baris.map((x) => <option key={x.principal} value={x.principal}>{namaP(x)}</option>)}</select>}</FormField>}
        </div>
    );
    if (!j) return <>{saring}{load.status === "galat" ? <ErrorState title="Rekonsiliasi belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={8} label="Memuat rekonsiliasi" />}</>;
    if (!d || !b) return <>{saring}<EmptyState title="Belum ada angka untuk bulan ini" message="Angka muncul sesudah faktur bulan ini dihitung pada malam hari." /></>;
    const t = turunan(b), k = d.kelengkapan, periksa = pemeriksaan(d).filter((x) => semua || !x.kode.startsWith("closing:") || x.kode === `closing:${b.principal}`), lengkap = persenLengkap(k), berikut = (j.terbitan[0]?.ke ?? 0) + 1;
    return (
        <>
            {saring}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {(k.tanpaRincian > 0 || k.hariBelum > 0) && <MessageStrip tone="warn" title={`Data ${persen(lengkap)} lengkap.`}>{[k.tanpaRincian > 0 && `${angka(k.tanpaRincian)} faktur (${rp(k.nilaiTanpaRincian)}) belum terbaca rinciannya`, k.hariBelum > 0 && `${k.hariBelum} tanggal dihitung ulang malam ini`].filter(Boolean).join("; ")}. Value, AO, dan EC bisa masih bertambah.</MessageStrip>}
            <div className="grid gap-3">
                <Section id="nilai" title={`Nilai penjualan ${semua ? "" : namaP(b)}`.trim()} subtitle={`${namaBulan(periode)}, sampai ${tanggalWita(d.sampai)}`}>
                    <div className="fi-sect-in"><KeyValues items={[["Penjualan bruto", rp(b.bruto)], [`Diskon ${persen(t.persenDiskon)}`.trim(), t.diskon === null ? BELUM : `- ${rp(t.diskon)}`], ["Value (sebelum PPN)", <b key="v">{rp(b.dpp)}</b>], ["PPN", rp(t.ppn)],
                        ...(b.nilaiTanpaRincian > 0 ? [["Faktur tanpa rincian", rp(b.nilaiTanpaRincian)] as [string, ReactNode]] : []), ["Nilai faktur termasuk PPN", rp(b.total)], [`Retur ${persen(t.persenRetur)}`.trim(), `- ${rp(b.retur)}`], ["Penjualan bersih termasuk PPN", <b key="b">{rp(t.bersih)}</b>],
                        [b.closing && !b.closing.lengkap ? `Realisasi target (file closing belum lengkap, sampai ${tanggalWita(b.closing.sampai)})` : "Realisasi target (file closing)", rp(b.realisasi)], ["Penerimaan kas", rp(b.penerimaan)]]} /></div>
                </Section>
                <Section id="cakupan" title="Cakupan target" subtitle={d.targetDari === "jks" ? "Target JKS, karena target resmi bulan ini belum diunggah" : d.targetDari === "resmi" ? "Target yang diunggah di Insentif Sales" : d.targetDari === "campuran" ? "Target yang diunggah di Insentif Sales, dan target JKS untuk Sales yang belum punya" : "Bulan ini belum punya target"}>
                    <div className="fi-sect-in"><KeyValues items={d.targetDari === null ? [["Value total", rp(b.dppBarang)], ["Pembagian target", BELUM]] : [["Sales bertarget", `${rp(b.bertarget)} (${persen(t.persenBertarget) || BELUM})`], ["Sales tanpa target", rp(b.tanpaTarget)], ["Akun kantor dan tanpa Sales", rp(b.kantor)], ["Jumlah", <b key="j">{rp(b.bertarget + b.tanpaTarget + b.kantor)}</b>]]} /></div>
                </Section>
                <Section id="distribusi" title="Toko dan transaksi" actions={b.outletPeriksa > 0 && semua ? <Button onClick={() => mulai("outlet_periksa", "", "Toko yang perlu diperiksa")}>Lihat toko yang perlu diperiksa</Button> : undefined}>
                    <div className="fi-sect-in"><KeyValues items={[[semua ? "AO, dijumlah per principal" : "AO", angka(b.ao)], ["AO per penugasan Sales", angka(b.aoSales)], ["Outlet fisik unik", angka(b.outlet)], ["Nama berbeda atau tidak ada di master, perlu diperiksa", angka(b.outletPeriksa)], ["EC transaksi", angka(b.ec)], ["Rata-rata nilai transaksi", rp(t.rataTransaksi)],
                        [b.setara ? `Value bulan lalu sampai hari kerja ke-${b.setara.hariKe}` : "Value bulan lalu setara", b.setara ? `${rp(b.setara.nilai)}${t.tumbuh === null ? "" : ` (${t.tumbuh > 0 ? "naik" : "turun"} ${persen(Math.abs(t.tumbuh))})`}` : BELUM]]} /></div>
                </Section>
                <Section id="periksa" title="Pemeriksaan silang" subtitle={`${periksa.filter((x) => x.hasil !== "cocok").length} perlu dilihat`} actions={<>{k.nomorGanda > 0 && <Button onClick={() => mulai("nomor_ganda", "", "Nomor faktur ganda")}>Lihat nomor ganda</Button>}{k.tanpaRincian > 0 && <Button onClick={() => mulai("tanpa_rincian", "", "Faktur tanpa rincian")}>Lihat faktur tanpa rincian</Button>}</>}>
                    <ul aria-label="Pemeriksaan silang" style={{ listStyle: "none", padding: 0, margin: 0 }}>{periksa.map((x) => <li key={x.kode} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "10px 16px" }}><span className="min-w-0" style={{ flex: "1 1 18rem" }}><b>{x.judul}</b><span className="fi-small" style={{ display: "block" }}>{x.isi}</span></span>
                        <StatusBadge tone={HASIL[x.hasil].tone}>{HASIL[x.hasil].label}{x.hasil === "selisih" && x.beda !== null && ` ${rp(Math.abs(x.beda))}`}</StatusBadge></li>)}</ul>
                </Section>
                {semua && <Section id="principal" title="Per principal">
                    <ResponsiveTable<NilaiPrincipal> title="Principal" count={d.baris.length} rows={d.baris} rowKey={(x) => x.principal || "-"} empty={{ title: "Belum ada principal" }} foot={{ label: "Semua principal", cells: { value: rp(d.total.dpp), retur: rp(d.total.retur), bersih: rp(t.bersih), ao: angka(d.total.ao) } }}
                        columns={[{ key: "p", header: "Principal", cell: (x) => <Button variant="tertiary" aria-label={`Buka ${namaP(x)}`} onClick={() => { setPrincipal(x.principal); setTelusur(null); }}>{namaP(x)}</Button> }, { key: "value", header: "Value", align: "end", cell: (x) => <span className="fi-tnum">{rp(x.dpp)}</span> },
                            { key: "retur", header: "Retur", align: "end", secondary: true, cell: (x) => <span className="fi-tnum">{rp(x.retur)}</span> }, { key: "bersih", header: "Bersih termasuk PPN", align: "end", secondary: true, cell: (x) => <span className="fi-tnum">{rp(turunan(x).bersih)}</span> },
                            { key: "ao", header: "AO", align: "end", cell: (x) => <span className="fi-tnum">{angka(x.ao)}</span> }, { key: "tumbuh", header: "Dibanding bulan lalu", align: "end", secondary: true, cell: (x) => <span className="fi-tnum">{tumbuh(turunan(x).tumbuh)}</span> }]}
                        mobileItem={(x) => <ListItem nama={namaP(x)} amount={rp(x.dpp)} title={`AO ${angka(x.ao)}, retur ${rp(x.retur)}`} meta="Dibanding bulan lalu" badge={<span>{tumbuh(turunan(x).tumbuh)}</span>} onClick={() => { setPrincipal(x.principal); setTelusur(null); }} />} />
                </Section>}
                {!semua && b.principal && !telusur && <span className="fi-btnrow"><Button variant="primary" onClick={() => mulai("sales", b.principal, namaP(b))}>Telusur Value sampai faktur</Button>{b.dokumenRetur > 0 && <Button onClick={() => mulai("retur", b.principal, `Retur ${namaP(b)}`)}>Lihat {angka(b.dokumenRetur)} dokumen retur</Button>}</span>}
                {telusur && <PanelTelusur key={`${periode}|${telusur.jenis}|${telusur.principal}`} periode={periode} sampai={d.sampai} awal={telusur} onTutup={() => setTelusur(null)} />}
                <Section id="terbitan" title="Laporan terbit" subtitle={j.terbitan.length ? `${j.terbitan.length} terbitan untuk ${namaBulan(periode)}` : undefined} actions={j.bolehTerbit ? <Button onClick={() => setTerbit(true)}>Terbitkan laporan…</Button> : undefined}>
                    {j.terbitan.length === 0 ? <EmptyState title="Belum ada laporan terbit" message="Laporan yang terbit menyimpan angka dan definisi saat itu, jadi koreksi sesudahnya tetap kelihatan." />
                        : <ul aria-label="Laporan terbit" style={{ listStyle: "none", padding: 0, margin: 0 }}>{j.terbitan.map((x) => <li key={x.id}><ListItem nama={`Terbitan ${x.ke}`} title={`${x.nama}, ${waktuWita(x.pada)}`} meta={`Data sampai ${tanggalWita(x.sampai)}`} current={buka === x.id} onClick={() => setBuka(buka === x.id ? null : x.id)} />
                            {buka === x.id && <div className="fi-sect-in"><PanelTerbitan id={x.id} kini={d} onTutup={() => setBuka(null)} /></div>}</li>)}</ul>}
                </Section>
            </div>
            {terbit && <ConfirmDialog open onClose={() => setTerbit(false)} title={`Terbitkan laporan ${namaBulan(periode)}?`} confirmLabel="Terbitkan" factsAlign="start"
                facts={[["Terbitan ke", String(berikut)], ["Data sampai", tanggalWita(d.sampai)], ["Kelengkapan", `${persen(lengkap)}${d.berjalan ? ", bulan masih berjalan" : ""}`], ["Akibat", "Angka dan definisinya disimpan permanen. Koreksi berikutnya menjadi terbitan baru"]]}
                reason={berikut > 1 ? { label: "Yang berubah sejak terbitan sebelumnya", min: CATATAN_MIN } : undefined}
                onConfirm={async (catatan) => { await kirim(URL_ANGKA, { periode, ke: berikut, catatan }); setTerbit(false); setKabar(`Laporan ${namaBulan(periode)} terbit.`); ulang(); }} />}
        </>
    );
}
