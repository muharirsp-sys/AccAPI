/*
 * Tujuan: Riwayat satu toko (P1.6, owner Q63-Q67): kondisi dibanding kebiasaannya, kemungkinan sebab, pembelian, nota, barang, kunjungan, peluang, dan catatan lapangan. Isinya hanya divisi yang boleh dibaca akun ini.
 * Caller: ./Pelanggan (`?no=`). Dependensi: GET /api/pelanggan?no=, POST catatan_tambah / catatan_tarik / peluang_usul, components/fiori. Main Functions: Toko (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { AnchorBar, Button, DaftarNilai, EmptyState, ErrorState, KeyValues, ListItem, MessageStrip, ObjectPageHeader, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { LABEL_MINGGU } from "@/app/(dashboard)/form-kontrol/shared";
import { LencanaKeluhan } from "@/app/(dashboard)/keluhan/bersama";
import { LencanaProgram, teksRealisasi } from "@/app/(dashboard)/program-toko/bersama";
import { baca, labelAntrean } from "@/app/(dashboard)/principal-order/bersama";
import { STATUS_PELUANG } from "@/lib/form-kontrol/peluang";
import { IZIN_PEL, JENIS_CATATAN, KONDISI, periksaCatatan, SUMBER_CATATAN, type JenisCatatan } from "@/lib/pelanggan/aturan";
import { JENIS_KELUHAN } from "@/lib/keluhan/aturan";
import { JENIS_PROGRAM } from "@/lib/program-toko/aturan";
import type { ProgramDiToko } from "@/lib/program-toko/db";
import type { Anggota, Catatan, DataToko, Produk } from "@/lib/pelanggan/db";
import { tanggalWita } from "@/lib/tampil";
import { angka, Ket, Lencana, rp, tindak, UL, URL_PEL } from "./bersama";

const GRUP: Record<NonNullable<DataToko["grup"]>, [Tone, string]> = { sah: ["pos", "Kelompok toko sudah disetujui"], belum: ["neu", "Kelompok toko belum disetujui"], beda: ["neu", "Diputus berdiri sendiri"], berubah: ["warn", "Nama berubah, kelompoknya perlu diperiksa lagi"] };
const STATUS_KUNJUNGAN: Record<string, string> = { ordered: "Ada order", active: "Ada order", not_order: "Tidak ada order" };
const naik = (kini: number, dulu: number) => (dulu > 0 ? `${kini >= dulu ? "naik" : "turun"} ${angka(Math.abs(Math.round((kini / dulu - 1) * 100)))}% dari tanggal yang sama bulan lalu` : "");

function FormCatatan({ no, onTutup, onBeres }: { no: string; onTutup: () => void; onBeres: (t: string) => void }) {
    const [jenis, setJenis] = useState<JenisCatatan | "">(""), [sumber, setSumber] = useState(""), [isi, setIsi] = useState("");
    const salah = periksaCatatan({ jenis, sumber, isi });
    return (
        <ConfirmDialog open onClose={onTutup} title="Tambah catatan toko" confirmLabel="Simpan catatan" confirmDisabled={salah ?? undefined} onConfirm={async () => { await tindak("catatan_tambah", { no, jenis, sumber, isi: isi.trim() }); onBeres("Catatan disimpan."); }}>
            <FormField label="Jenis catatan" required help={!jenis ? undefined : JENIS_CATATAN[jenis].bersama ? "Terlihat oleh semua divisi yang melayani toko ini setelah kelompoknya disetujui." : "Hanya terlihat oleh divisi pelanggan ini."}>{(a) => <select {...a} className="fi-input" value={jenis} onChange={(e) => setJenis(e.target.value as JenisCatatan)}><option value="">Pilih jenis</option>{Object.entries(JENIS_CATATAN).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>}</FormField>
            <FormField label="Sumbernya" required>{(a) => <select {...a} className="fi-input" value={sumber} onChange={(e) => setSumber(e.target.value)}><option value="">Pilih sumber</option>{Object.entries(SUMBER_CATATAN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
            <FormField label="Isi catatan" required help="Jangan tulis nomor telepon, KTP, rekening, atau nominal uang.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={300} value={isi} onChange={(e) => setIsi(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}

const muatPrincipal = () => baca(`${URL_PEL}?principal=1`, (j) => j.rows as string[], "Daftar principal gagal dimuat.");
function FormUsulan({ no, onTutup, onBeres }: { no: string; onTutup: () => void; onBeres: (t: string) => void }) {
    const [load] = useLoad(muatPrincipal), [principle, setPrinciple] = useState(""), [alasan, setAlasan] = useState("");
    const salah = !principle ? "Pilih principal." : alasan.trim().length < 10 ? "Tulis alasannya, sedikitnya 10 huruf." : periksaCatatan({ jenis: "lainnya", sumber: "lainnya", isi: alasan });
    return (
        <ConfirmDialog open onClose={onTutup} title="Usulkan peluang untuk principal lain" confirmLabel="Kirim usulan" confirmDisabled={salah ?? undefined} description="Usulan diteruskan ke Sales principal itu, atau ke BD bila belum ada Sales yang jelas. Nama Anda tercatat sebagai yang mengusulkan."
            onConfirm={async () => { await tindak("peluang_usul", { no, principle, alasan: alasan.trim() }); onBeres(`Usulan untuk ${principle} diterima. Bila toko ini sudah ada di daftar principal itu, usulannya tidak dicatat dua kali.`); }}>
            <FormField label="Principal" required error={load.status === "galat" ? load.error : undefined}>{(a) => <select {...a} className="fi-input" value={principle} onChange={(e) => setPrinciple(e.target.value)}><option value="">{load.data ? "Pilih principal" : "Memuat…"}</option>{load.data?.map((p) => <option key={p} value={p}>{p}</option>)}</select>}</FormField>
            <FormField label="Kenapa toko ini cocok" required help="Dibaca Sales principal lain. Jangan tulis nilai belanja atau nomor pribadi.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={300} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}

function DaftarBarang({ judul, rows, kosong, divisi }: { judul: string; rows: Produk[]; kosong: string; divisi: boolean }) {
    return (
        <ResponsiveTable<Produk> title={judul} count={rows.length} rows={rows} rowKey={(p) => `${p.kode}|${p.divisi}`} empty={{ title: kosong }}
            columns={[{ key: "nama", header: "Barang", cell: (p) => <>{p.nama}<span className="fi-codes">{p.kode}{divisi ? `, ${p.divisi}` : ""}</span>{p.kosong && <StatusBadge tone="warn">Stok kosong</StatusBadge>}</> }, { key: "kali", header: "Hari belanja", align: "end", secondary: true, cell: (p) => <span className="fi-tnum">{angka(p.kali)}</span> },
                { key: "terakhir", header: "Terakhir dibeli", cell: (p) => tanggalWita(p.terakhir) }, { key: "nilai", header: "Value 90 hari", align: "end", cell: (p) => <span className="fi-tnum">{rp(p.dpp90)}</span> }]}
            mobileItem={(p) => <ListItem nama={p.nama} amount={rp(p.dpp90)} title={`${p.kode}${divisi ? `, ${p.divisi}` : ""}`} meta={`Terakhir ${tanggalWita(p.terakhir)}`} badge={p.kosong ? <StatusBadge tone="warn">Stok kosong</StatusBadge> : undefined} />} />
    );
}

export default function Toko({ no, izin }: { no: string; izin: string[] }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_PEL}?no=${encodeURIComponent(no)}`, (j) => ({ ...j.toko as DataToko, program: (j.program ?? null) as ProgramDiToko[] | null }), "Riwayat toko gagal dimuat."), [no]));
    const [buka, setBuka] = useState<"catatan" | "usul" | null>(null), [tarik, setTarik] = useState<Catatan | null>(null), [kabar, setKabar] = useState("");
    const t = load.data, jejak = [{ label: "Pelanggan 360", href: "/pelanggan" }, { label: t?.nama ?? no }];
    if (!t) return <div className="fi-page"><ObjectPageHeader breadcrumbs={jejak} title={no} />{load.status === "galat" ? <ErrorState title="Riwayat toko belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={8} label="Memuat riwayat toko" />}</div>;
    const beres = (teks: string) => { setBuka(null); setTarik(null); setKabar(teks); ulang(); }, banyak = [t.anggota, t.nota.baris, t.faktur, t.retur, t.produk].some((x) => x.some((y) => y.divisi !== t.anggota[0].divisi)) || t.anggota.length > 1, berhenti = t.produk.filter((p) => p.berhenti), rutin = t.produk.filter((p) => !p.berhenti), n = t.nota.ringkas, nilai = (x: number) => (t.sampai ? rp(x) : "Belum dihitung"), tren = naik(t.omzet.bulanIni, t.omzet.bulanLalu);
    return (
        <div className="fi-page">
            <ObjectPageHeader breadcrumbs={jejak} title={t.nama} status={<Lencana k={t.kondisi.kondisi} />}
                actions={<><Button onClick={() => setBuka("usul")}>Usulkan peluang…</Button><Button variant="primary" onClick={() => setBuka("catatan")}>Tambah catatan…</Button></>}
                attributes={[{ label: "Kode", value: t.no }, { label: "Jenis toko", value: t.kategori ?? "-" }, { label: "Divisi", value: t.anggota.map((a) => a.divisi).join(", ") }, { label: "Alamat", value: t.alamat ?? "-" }]} />
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <AnchorBar anchors={[{ id: "kondisi", label: "Kondisi" }, { id: "nota", label: "Nota" }, { id: "barang", label: "Barang" }, { id: "kunjungan", label: "Kunjungan" }, { id: "program", label: "Program" }, { id: "keluhan", label: "Keluhan" }, { id: "catatan", label: "Catatan" }, { id: "peluang", label: "Peluang" }]} />
            <Section id="kondisi" title="Kondisi pembelian" subtitle={t.sampai ? `Data sampai ${tanggalWita(t.sampai)}` : "Data penjualan belum dihitung"}>
                <div className="fi-sect-in grid gap-3">
                    <p style={{ margin: 0 }}><b>{KONDISI[t.kondisi.kondisi].label}.</b> {t.kondisi.alasan}</p>
                    {t.sebab.length > 0 && <div><p className="fi-small" style={{ margin: "0 0 4px" }}>Periksa ini dulu sebelum menyimpulkan toko berhenti:</p><ul className="fi-titik" aria-label="Kemungkinan sebab">{t.sebab.map((s) => <li key={s}>{s}</li>)}</ul></div>}
                    {t.aturan.length > 0 && <div><p className="fi-small" style={{ margin: "0 0 4px" }}>Dari aturan usaha yang berlaku:</p><ul className="fi-titik" aria-label="Dari aturan usaha">{t.aturan.map((x) => <li key={`${x.nomor}|${x.kunci}`}>{x.pesan} <Ket>{x.nama}, sejak {tanggalWita(x.sejak)}{t.anggota.length > 1 ? `, ${x.kunci}` : ""}{x.ditangani ? ", sudah ditangani" : ""}</Ket></li>)}</ul></div>}
                    <KeyValues items={[["Value bulan ini", nilai(t.omzet.bulanIni)], ["Value bulan lalu sampai tanggal yang sama", nilai(t.omzet.bulanLalu)], ...(tren ? [["Perubahan", tren] as [string, string]] : []), ["Value 90 hari", nilai(t.omzet.hari90)], ["Jenis barang 30 hari terakhir", t.sampai ? angka(t.omzet.barang30) : "Belum dihitung"]]} />
                </div>
                {t.anggota.length > 1 && <ResponsiveTable<Anggota> title="Per divisi" count={t.anggota.length} rows={t.anggota} rowKey={(a) => a.no} empty={{ title: "Tidak ada divisi" }}
                    columns={[{ key: "d", header: "Divisi", cell: (a) => <><b>{a.divisi}</b><span className="fi-codes">{a.no}{a.nama !== t.nama ? `, ${a.nama}` : ""}</span>{a.nonaktif && <Ket>Nonaktif di Accurate</Ket>}</> }, { key: "k", header: "Kondisi", cell: (a) => <><Lencana k={a.kondisi.kondisi} /><Ket>{a.kondisi.alasan}</Ket></> },
                        { key: "v", header: "Value 90 hari", align: "end", cell: (a) => <span className="fi-tnum">{rp(a.dpp90)}</span> }, { key: "s", header: "Belum dibayar", align: "end", cell: (a) => <span className="fi-tnum">{rp(a.nota?.sisa ?? 0)}</span> }]}
                    mobileItem={(a) => <ListItem nama={a.nonaktif ? `${a.divisi} (nonaktif)` : a.divisi} amount={rp(a.dpp90)} title={a.kondisi.alasan} meta={`Belum dibayar ${rp(a.nota?.sisa ?? 0)}`} badge={<Lencana k={a.kondisi.kondisi} />} />} />}
                {t.grup && <div className="fi-sect-in"><span><StatusBadge tone={GRUP[t.grup][0]} wrap>{GRUP[t.grup][1]}</StatusBadge></span></div>}
            </Section>
            <Section id="nota" title="Nota belum lunas" subtitle={n.jumlah ? `${angka(n.jumlah)} nota, ${rp(n.sisa)}${n.lewatTempo ? `, ${angka(n.lewatTempo)} lewat jatuh tempo` : ""}` : undefined}>
                {t.nota.baris.length === 0 ? <EmptyState title="Tidak ada nota yang belum lunas" /> : <ResponsiveTable<DataToko["nota"]["baris"][number]> title="Nota" rows={t.nota.baris} rowKey={(x) => String(x.id)} empty={{ title: "Tidak ada nota yang belum lunas" }}
                    columns={[{ key: "no", header: "Nomor", cell: (x) => <>{x.nomor}{banyak && <span className="fi-codes">{x.divisi}</span>}</> }, { key: "tgl", header: "Tanggal", secondary: true, cell: (x) => tanggalWita(x.tanggal) }, { key: "umur", header: "Umur", align: "end", cell: (x) => `${angka(x.umur)} hari` },
                        { key: "lewat", header: "Jatuh tempo", cell: (x) => (x.lewatTempo ? <StatusBadge tone="neg">Lewat {angka(x.lewatTempo)} hari</StatusBadge> : x.jatuhTempo ? tanggalWita(x.jatuhTempo) : "-") }, { key: "sisa", header: "Sisa", align: "end", cell: (x) => <span className="fi-tnum">{rp(x.sisa)}</span> }]}
                    mobileItem={(x) => <ListItem doc={x.nomor} amount={rp(x.sisa)} title={`${tanggalWita(x.tanggal)}, umur ${angka(x.umur)} hari`} meta={banyak ? x.divisi : undefined} badge={x.lewatTempo ? <StatusBadge tone="neg">Lewat {angka(x.lewatTempo)} hari</StatusBadge> : undefined} />} />}
                <div className="fi-sect-in grid gap-3">
                    {t.tertunda.length > 0 && <div><h3 className="fi-title-3">Order belum menjadi faktur</h3><ul style={UL}>{t.tertunda.map((x, i) => <li key={i}>{tanggalWita(x.tanggal)}, {x.divisi} <StatusBadge tone={labelAntrean(x.status).tone}>{labelAntrean(x.status).label}</StatusBadge></li>)}</ul></div>}
                    <div><h3 className="fi-title-3">Faktur terakhir</h3>{t.faktur.length === 0 ? <p className="fi-muted" style={{ margin: 0 }}>Belum ada faktur.</p> : <DaftarNilai label="Faktur terakhir" items={t.faktur.map((x) => ({ key: x.nomor, nama: x.nomor, ket: `${tanggalWita(x.tanggal)}${banyak ? `, ${x.divisi}` : ""}`, nilai: rp(x.total), ketNilai: x.sisa > 0.5 ? `sisa ${rp(x.sisa)}` : "lunas" }))} />}</div>
                    {t.retur.length > 0 && <div><h3 className="fi-title-3">Retur terakhir</h3><DaftarNilai label="Retur terakhir" items={t.retur.map((x) => ({ key: x.nomor, nama: x.nomor, ket: `${tanggalWita(x.tanggal)}${banyak ? `, ${x.divisi || "divisi tidak tercantum"}` : ""}`, nilai: rp(x.total) }))} /></div>}
                </div>
            </Section>
            <Section id="barang" title="Barang yang dibeli" subtitle="6 bulan terakhir">
                {berhenti.length > 0 && <DaftarBarang judul="Biasa dibeli, sekarang tidak" rows={berhenti} kosong="" divisi={banyak} />}
                <DaftarBarang judul="Masih dibeli" rows={rutin} kosong="Belum ada pembelian dalam 6 bulan terakhir" divisi={banyak} />
            </Section>
            <Section id="kunjungan" title="Kunjungan" subtitle={t.jadwal.length ? undefined : "Belum ada jadwal kunjungan"}>
                {t.jadwal.length > 0 && <div className="fi-sect-in"><h3 className="fi-title-3">Jadwal</h3><DaftarNilai label="Jadwal" items={t.jadwal.map((j, i) => ({ key: String(i), nama: j.sales, ket: j.divisi, nilai: j.hari ?? "Hari belum diisi", ketNilai: `${LABEL_MINGGU[j.minggu] ? `${LABEL_MINGGU[j.minggu].toLowerCase()}, ` : ""}${angka(j.frekuensi)} kali sebulan` }))} /></div>}
                {t.kunjungan.length === 0 ? <EmptyState title="Belum ada kunjungan yang tercatat" message="Kunjungan muncul setelah Sales check-in dari aplikasi." /> : <ul aria-label="Kunjungan terakhir" style={UL}>{t.kunjungan.map((k, i) => <li key={i}><ListItem nama={tanggalWita(k.tanggal)} title={`${k.sales}${banyak ? `, ${k.divisi}` : ""}`} meta={[k.alasan, k.kondisi].filter(Boolean).join(", ") || undefined} badge={<StatusBadge tone={STATUS_KUNJUNGAN[k.status] === "Ada order" ? "pos" : "neu"}>{STATUS_KUNJUNGAN[k.status] ?? "Dikunjungi"}</StatusBadge>} /></li>)}</ul>}
            </Section>
            <Section id="program" title="Program" subtitle={t.program?.length ? `${angka(t.program.length)} program` : undefined}>
                {t.program === null ? <EmptyState title="Program toko belum bisa ditampilkan" message="Muat ulang halaman ini. Bagian lain tetap bisa dipakai." /> : t.program.length === 0 ? <EmptyState title="Toko ini tidak sedang ikut program" message="Yang tampil hanya program berkewajiban, misalnya display, listing, atau target pembelian." />
                    : <ul aria-label="Program toko" style={UL}>{t.program.map((p) => <li key={p.id}><ListItem doc={p.nomor} title={p.nama} badge={<LencanaProgram s={p.toko.status} />}
                        meta={`${JENIS_PROGRAM[p.jenis].label}${banyak ? `, ${p.principal}` : ""}, sampai ${tanggalWita(p.sampai)}${teksRealisasi(p, p.toko) ? `. ${teksRealisasi(p, p.toko)}` : ""}`} /></li>)}</ul>}
            </Section>
            <Section id="keluhan" title="Keluhan" subtitle={t.keluhan.length ? `${angka(t.keluhan.length)} keluhan` : undefined}>
                {t.keluhan.length === 0 ? <EmptyState title="Belum ada keluhan yang tercatat" message="Sales mencatat keluhan dari layar kunjungan, kantor dari halaman Keluhan Pelanggan." />
                    : <ul aria-label="Keluhan toko" style={UL}>{t.keluhan.map((k) => <li key={k.id}><ListItem href={`/keluhan?id=${k.id}`} doc={k.nomor} title={`${JENIS_KELUHAN[k.jenis].label}: ${k.uraian}`} meta={`${tanggalWita(k.tanggal)}${banyak ? `, ${k.divisi}` : ""}`} badge={<LencanaKeluhan s={k.status} />} /></li>)}</ul>}
            </Section>
            <Section id="catatan" title="Catatan lapangan" subtitle={t.catatan.length ? `${angka(t.catatan.length)} catatan` : undefined}>
                {t.catatan.length === 0 ? <EmptyState title="Belum ada catatan" message="Tulis jam kunjungan, hari penerimaan barang, atau kendala pengiriman supaya kunjungan berikutnya lebih mudah." />
                    : <ul aria-label="Catatan lapangan" style={UL}>{t.catatan.map((c) => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "8px 12px" }}>
                        <span style={{ minWidth: 0, overflowWrap: "anywhere" }}><b>{JENIS_CATATAN[c.jenis].label}:</b> {c.isi}<Ket>{c.olehNama}, {tanggalWita(c.pada)}. {SUMBER_CATATAN[c.sumber as keyof typeof SUMBER_CATATAN]}</Ket></span>
                        {(c.milik || izin.includes(IZIN_PEL.sahkan)) && <Button variant="tertiary" aria-label={`Tarik catatan ${JENIS_CATATAN[c.jenis].label}`} onClick={() => setTarik(c)}>Tarik…</Button>}</li>)}</ul>}
            </Section>
            <Section id="peluang" title="Peluang bulan ini" subtitle={t.peluang.length ? `${angka(t.peluang.length)} peluang` : undefined}>
                {t.peluang.length === 0 ? <EmptyState title="Belum ada peluang untuk divisi yang Anda lihat" /> : <ul aria-label="Peluang bulan ini" style={UL}>{t.peluang.map((p) => <li key={p.id}><ListItem nama={p.principle} title={p.kalimat} meta={p.barang.length ? `Tawarkan: ${p.barang.map((b) => b.nama).join(", ")}` : undefined} badge={<StatusBadge tone={p.status === "berhasil" ? "pos" : p.status === "ditolak" || p.status === "dibuang" ? "neu" : "info"}>{STATUS_PELUANG[p.status]}</StatusBadge>} /></li>)}</ul>}
            </Section>
            {buka === "catatan" && <FormCatatan no={t.no} onTutup={() => setBuka(null)} onBeres={beres} />}
            {buka === "usul" && <FormUsulan no={t.no} onTutup={() => setBuka(null)} onBeres={beres} />}
            {tarik && <ConfirmDialog open onClose={() => setTarik(null)} title="Tarik catatan ini?" description={tarik.isi} confirmLabel="Tarik catatan" tone="negative" onConfirm={async () => { await tindak("catatan_tarik", { id: tarik.id }); beres("Catatan ditarik."); }} />}
        </div>
    );
}
