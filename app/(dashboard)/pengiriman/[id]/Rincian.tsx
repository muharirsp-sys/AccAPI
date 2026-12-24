/*
 * Tujuan: Satu perjalanan (owner Q174-Q190). Isi layar mengikuti tahapnya: disusun = muatan; di jalan = hasil per nota; kembali = hitung barang, terima nota asli, lalu tutup.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/pengiriman, ./{MuatFaktur,Gudang,PilihSrb}, ../{bersama,Bukti,FormJalan}, components/fiori. Main Functions: Rincian (default). Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useCallback, useState } from "react";
import { Plus, Printer } from "lucide-react";
import { Button, EmptyState, ErrorState, Flow, KeyValues, MessageStrip, ObjectPageHeader, ResponsiveTable, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { kirimFk } from "@/app/(dashboard)/form-kontrol/lapangan";
import { IZIN_KIRIM, LABEL_COD, LABEL_NOTA } from "@/lib/pengiriman/aturan";
import type { NotaRinci, PerjalananRinci } from "@/lib/pengiriman/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { waktuWita } from "@/lib/tampil";
import { alasanTeks, angka, bacaKirim, BarangKurang, BarisPonsel, fotoKirim, LencanaHasil, LencanaJalan, rp, tindakKirim, URL_KIRIM } from "../bersama";
import { formLaporan, HasilNota } from "../Bukti";
import { FormJalan } from "../FormJalan";
import { Gudang } from "./Gudang";
import { MuatFaktur } from "./MuatFaktur";
import { PilihSrb } from "./PilihSrb";

type Tanya = { aksi: "berangkat" | "kembali" | "batalkan" | "tutup" } | { aksi: "batal_hasil"; nota: NotaRinci } | { aksi: "srb_tidak_diambil"; srb: PerjalananRinci["srb"][number] } | null;
const TAHAP = ["disusun", "berangkat", "kembali", "ditutup"] as const, NAMA_TAHAP = ["Disusun", "Di jalan", "Kembali", "Selesai"];
const AKSI: Record<string, string> = { muat: "Faktur dimuat", keluarkan: "Faktur dikeluarkan", pasang_srb: "SRB ditambahkan", lepas_srb: "SRB dilepas", srb_tidak_diambil: "SRB tidak jadi diambil", berangkat: "Berangkat", kembali: "Kembali ke gudang", terima_gudang: "Barang atau nota diterima gudang",
    batalkan: "Dibatalkan", tutup: "Ditutup", tutup_pengecualian: "Ditutup dengan pengecualian", batal_hasil: "Hasil satu nota dibatalkan", isi_terima: "Jumlah diterima dilengkapi", izinkan_cod: "COD diizinkan", cabut_cod: "Izin COD dicabut", susun: "Perjalanan disusun", ubah: "Perjalanan diubah" };

export default function Rincian({ id }: { id: number }) {
    const [load, ulang] = useLoad(useCallback(async () => {
        const [r, i] = await Promise.all([bacaKirim<PerjalananRinci>(`?id=${id}`, "Perjalanan gagal dimuat."), bacaKirim<{ izin: string[]; hariIni: string }>("", "Izin akun gagal dibaca.")]);
        return r.data && i.data ? { status: "siap" as const, data: { p: r.data, izin: i.data.izin, hariIni: i.data.hariIni } } : { status: "galat" as const, error: r.error ?? i.error };
    }, [id]));
    const [kabar, setKabar] = useState(""), [muat, setMuat] = useState(false), [ubah, setUbah] = useState(false), [srb, setSrb] = useState(false), [catat, setCatat] = useState<{ nota: NotaRinci; kiriman: string } | null>(null);
    const [tanya, setTanya] = useState<Tanya>(null), [alasan, setAlasan] = useState(""), [pj, setPj] = useState(""), [pilih, setPilih] = useState<Set<string>>(new Set());
    if (!load.data) return <div className="fi-page">{load.status === "galat" ? <ErrorState title="Perjalanan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={8} label="Memuat perjalanan" />}</div>;
    const { p, izin, hariIni } = load.data, atur = izin.includes(IZIN_KIRIM.atur), gudang = atur || izin.includes(IZIN_KIRIM.gudang), disusun = p.status === "disusun", jalan = p.status === "berangkat" || p.status === "kembali", ada = p.nota.length + p.srb.length > 0;
    const berubah = (teks: string) => { setKabar(teks); setTanya(null); setAlasan(""); setPj(""); setPilih(new Set()); ulang(); };
    const laku = async (aksi: string, isi: Record<string, unknown>, teks: string) => { await tindakKirim(aksi, { id: p.id, ...isi }); berubah(teks); };
    const belum = p.nota.filter((n) => n.hasil === "menunggu").length, nilai = p.nota.reduce((n, x) => n + x.nilai, 0), terpilih = p.nota.filter((n) => pilih.has(String(n.id))), tahap = TAHAP.indexOf(p.status as typeof TAHAP[number]);
    const lewat = (n: NotaRinci) => n.hasil === "menunggu" && n.batas < hariIni;
    const uangNota = (n: NotaRinci) => (n.codNominal !== null ? `${rp(n.codNominal)} ${LABEL_COD[n.codMetode ?? "tunai"].toLowerCase()}, ${n.codKasirPada ? `diterima ${n.codKasirNama}` : "belum di Kasir"}` : n.cod ? "Boleh menerima uang" : "");
    const aksiNota = (n: NotaRinci) => (!atur ? null : <span className="fi-btnrow" style={{ justifyContent: "flex-end" }}>
        {n.hasil === "menunggu" && (disusun || p.status === "berangkat") && <Button variant="tertiary" onClick={() => void laku("cod", { id: n.id, cod: !n.cod }, n.cod ? `Izin COD ${n.nomor} dicabut.` : `${n.nomor} boleh menerima uang.`).catch((e: Error) => setKabar(e.message))}>{n.cod ? "Cabut COD" : "Izinkan COD"}</Button>}
        {jalan && n.hasil === "menunggu" && <Button onClick={() => setCatat({ nota: n, kiriman: crypto.randomUUID() })} aria-label={`Catat hasil ${n.nomor}`}>Catat hasil</Button>}
        {jalan && n.hasil !== "menunggu" && n.aktif && !n.codKasirPada && n.nota !== "incaso" && <Button variant="tertiary" onClick={() => { setAlasan(""); setTanya({ aksi: "batal_hasil", nota: n }); }} aria-label={`Batalkan hasil ${n.nomor}`}>Batalkan hasil</Button>}</span>);
    const status = (n: NotaRinci) => <><LencanaHasil h={n.hasil} />{lewat(n) && <span style={{ display: "block", marginTop: 4 }}><StatusBadge tone="neg">{`Batas kirim ${tanggalPendek(n.batas)}`}</StatusBadge></span>}</>;
    return (
        <div className="fi-page">
            <ObjectPageHeader breadcrumbs={[{ label: "Pengiriman", href: "/pengiriman" }, { label: `Perjalanan ${p.id}` }]} title={`${p.driverNama}, ${tanggalPendek(p.tanggal)}`} status={<LencanaJalan s={p.status} />}
                attributes={[{ label: "Kendaraan", value: `${p.plat} (${p.jenis})` }, { label: "Kernet", value: p.kernet || "Tidak ada" }, { label: "Muatan", value: `${angka(p.nota.length)} nota, ${rp(nilai)}` }, ...(p.berangkatPada ? [{ label: "Berangkat", value: `${waktuWita(p.berangkatPada)} WITA` }] : []),
                    ...(p.kembaliPada ? [{ label: "Kembali", value: `${waktuWita(p.kembaliPada)} WITA` }] : []), ...(p.ditutupPada ? [{ label: "Ditutup", value: `${waktuWita(p.ditutupPada)} WITA oleh ${p.ditutupNama}` }] : [])]}
                flow={p.status === "dibatalkan" ? undefined : <Flow label="Tahap perjalanan" steps={NAMA_TAHAP.map((label, i) => ({ label, state: i < tahap || p.status === "ditutup" ? "done" : i === tahap ? "current" : "todo" }))} />}
                actions={<>
                    {ada && p.status !== "dibatalkan" && <a className="fi-btn fi-btn--secondary" href={`${URL_KIRIM}/cetak?perjalanan=${p.id}`} target="_blank" rel="noopener noreferrer"><Printer className="fi-icon" aria-hidden />Cetak daftar muatan</a>}
                    {disusun && atur && <><Button onClick={() => setUbah(true)}>Ubah</Button><Button variant="tertiary" onClick={() => setTanya({ aksi: "batalkan" })}>Batalkan</Button>
                        <Button variant="primary" disabled={!ada || p.tanggal > hariIni} disabledReason={!ada ? "Muat faktur atau SRB dulu" : "Tanggal kirimnya belum tiba"} onClick={() => setTanya({ aksi: "berangkat" })}>Berangkatkan</Button></>}
                    {p.status === "berangkat" && gudang && <Button variant="primary" onClick={() => setTanya({ aksi: "kembali" })}>Kendaraan sudah kembali</Button>}
                    {p.status === "kembali" && atur && <Button variant={p.halangan.length ? "secondary" : "primary"} onClick={() => setTanya({ aksi: "tutup" })}>Tutup perjalanan</Button>}
                </>} />
            {kabar && <MessageStrip tone="info" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            {p.status === "kembali" && p.halangan.length > 0 && <MessageStrip tone="warn" title="Yang harus dibereskan sebelum ditutup."><ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{p.halangan.map((h) => <li key={h.kunci}>{h.label}: {h.jumlah} ({h.contoh.join("; ")}{h.jumlah > h.contoh.length ? ", dan lainnya" : ""})</li>)}</ul></MessageStrip>}
            {p.pengecualian && <MessageStrip tone="warn" title={`Ditutup dengan pengecualian, tanggung jawab ${p.pengecualian.penanggungJawab}.`}>{p.pengecualian.alasan} Yang tersisa: {p.pengecualian.halangan.map((h) => `${h.label.toLowerCase()} (${h.jumlah})`).join("; ")}.</MessageStrip>}
            {muat && disusun && <MuatFaktur perjalananId={p.id} tanggalKirim={p.tanggal} onTutup={() => setMuat(false)} onJadi={(n, s) => { setMuat(false); berubah(`${angka(n)} faktur dimuat.${s ? ` ${s} SRB dari toko yang sama ikut dibawa.` : ""}`); }} />}
            {p.status === "kembali" && <Gudang key={load.data.p.nota.map((n) => `${n.id}${n.hasil}${n.nota}${n.barang.map((b) => b.fisik).join()}`).join()} p={p} boleh={gudang} atur={atur} onJadi={berubah} />}
            <ResponsiveTable<NotaRinci> title="Nota" count={p.nota.length} rows={p.nota} rowKey={(n) => String(n.id)} rowLabel={(n) => `${n.nomor} ${n.toko}`} {...(disusun && atur && p.nota.length ? { selected: pilih, onSelectedChange: setPilih } : {})}
                actions={disusun && atur ? <>{terpilih.length > 0 && <Button onClick={() => void laku("keluarkan", { nota: terpilih.map((n) => n.id) }, `${terpilih.length} faktur dikeluarkan.`).catch((e: Error) => setKabar(e.message))}>Keluarkan ({terpilih.length})</Button>}
                    {!muat && <Button variant={p.nota.length ? "secondary" : "primary"} icon={<Plus className="fi-icon" aria-hidden />} onClick={() => setMuat(true)}>Tambah faktur</Button>}</> : undefined}
                empty={{ title: "Belum ada faktur", message: disusun ? "Tambahkan faktur yang akan dibawa kendaraan ini." : "Perjalanan ini hanya mengambil retur." }}
                columns={[{ key: "toko", header: "Toko", cell: (n) => <>{n.toko}<span className="fi-codes">{n.customerNo}{n.area ? `, ${n.area}` : ""}</span></> }, { key: "nota", header: "Nota", cell: (n) => <>{n.nomor}<span className="fi-codes">{n.divisi}, {tanggalPendek(n.tanggalFaktur)}{n.termin ? `, ${n.termin}` : ""}</span></> },
                    { key: "hasil", header: "Hasil", cell: status }, ...(p.nota.some((n) => n.cod) ? [{ key: "cod", header: "COD", secondary: true, cell: (n: NotaRinci) => uangNota(n) || "Tidak" }] : []), { key: "nilai", header: "Nilai", align: "end" as const, cell: (n) => <span className="fi-tnum">{rp(n.nilai)}</span> },
                    ...(atur && (disusun || jalan) ? [{ key: "aksi", header: "Tindakan", align: "end" as const, cell: aksiNota }] : [])]}
                rincian={{ nama: (n) => n.nomor, isi: (n) => <IsiNota n={n} uang={uangNota(n)} /> }}
                mobileItem={(n) => <BarisPonsel doc={n.nomor} amount={rp(n.nilai)} title={n.toko} meta={`${n.divisi}${uangNota(n) ? `, ${uangNota(n)}` : ""}`} badge={status(n)} aksi={aksiNota(n)} pilih={disusun && atur ? { label: `Pilih ${n.nomor} ${n.toko}`, set: pilih, kunci: String(n.id), ganti: setPilih } : undefined} />} />
            {(p.srb.length > 0 || (disusun && atur)) && <Section id="srb" title="Barang retur yang diambil" subtitle={p.srb.length ? `${p.srb.length} SRB` : "SRB dari toko yang dikunjungi ikut otomatis"} actions={disusun && atur ? <Button onClick={() => setSrb(true)}>Tambah SRB</Button> : undefined}>
                <div className="fi-sect-in">{p.srb.length === 0 ? <EmptyState title="Tidak ada SRB di perjalanan ini" /> : <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{p.srb.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                        <div className="min-w-0" style={{ flex: "1 1 18rem" }}><b>{s.toko}</b><span className="fi-codes">{s.nomor}, {s.principle}, berlaku sampai {tanggalPendek(s.berlakuSampai)}</span>
                            {s.baris.map((b) => <span key={b.returId} className="fi-small" style={{ display: "block" }}>{b.nama}: {disusun ? `${angka(b.disetujui - b.diambil)} ${b.satuan}` : `diambil ${angka(b.diambil)} dari ${angka(b.disetujui)} ${b.satuan}`}{b.belumDiperiksa ? ", belum diperiksa gudang" : ""}</span>)}</div>
                        {disusun && atur && <Button variant="tertiary" aria-label={`Lepas ${s.nomor}`} onClick={() => void laku("srb", { srbId: s.id, pasang: false }, `${s.nomor} dilepas dari perjalanan ini.`).catch((e: Error) => setKabar(e.message))}>Lepas</Button>}
                        {p.status === "kembali" && atur && s.belumDiambil && <Button aria-label={`${s.nomor} tidak jadi diambil`} onClick={() => setTanya({ aksi: "srb_tidak_diambil", srb: s })}>Tidak jadi diambil</Button>}
                    </li>))}</ul>}
                    {p.status === "kembali" && p.srb.some((s) => s.baris.some((b) => b.belumDiperiksa > 0)) && <MessageStrip tone="info">Barang retur diperiksa di layar <Link href="/retur">Retur dan SRB</Link>.</MessageStrip>}</div>
            </Section>}
            <Section id="riwayat" title="Riwayat"><div className="fi-sect-in">{p.riwayat.length === 0 ? <EmptyState title="Belum ada riwayat" /> : <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{p.riwayat.map((r, i) => <li key={i} style={{ borderTop: "1px solid var(--line)", padding: "8px 0" }}>{AKSI[r.aksi] ?? r.aksi}{typeof r.isi?.alasan === "string" ? `: ${r.isi.alasan}` : ""}<span className="fi-codes">{waktuWita(r.pada)} WITA, {r.oleh}</span></li>)}</ul>}</div></Section>

            {ubah && <FormJalan awal={{ id: p.id, tanggal: p.tanggal, kendaraanId: p.kendaraanId, driverId: p.driverId, kernet: p.kernet }} hariIni={hariIni} onTutup={() => setUbah(false)} onJadi={() => { setUbah(false); berubah("Perjalanan tersimpan."); }} />}
            {srb && <PilihSrb tanggal={p.tanggal} onTutup={() => setSrb(false)} onPilih={async (s) => { await tindakKirim("srb", { id: p.id, srbId: s.id, pasang: true }); setSrb(false); berubah(`${s.nomor} ditambahkan.`); }} />}
            {catat && <HasilNota nota={catat.nota} onTutup={() => setCatat(null)} onSimpan={async (l) => { await kirimFk(`${URL_KIRIM}/hasil`, formLaporan(l, catat.kiriman), { ulangAman: true }); setCatat(null); berubah(`Hasil ${catat.nota.nomor} tercatat atas nama Anda.`); }} />}
            <ConfirmDialog open={tanya?.aksi === "berangkat"} onClose={() => setTanya(null)} title="Berangkatkan perjalanan ini?" description="Sesudah berangkat, muatannya tidak bisa diubah lagi." facts={[["Nota", angka(p.nota.length)], ["Nilai", rp(nilai)], ["SRB", angka(p.srb.length)]]} confirmLabel="Berangkatkan" onConfirm={() => laku("berangkat", {}, "Perjalanan berangkat. Driver sudah bisa mencatat hasil di ponselnya.")} />
            <ConfirmDialog open={tanya?.aksi === "kembali"} onClose={() => setTanya(null)} title="Kendaraan sudah kembali?" description={belum ? `${belum} nota belum ada hasilnya. Hasilnya masih bisa dicatat sesudah ini.` : "Sesudah ini gudang menghitung barang yang kembali dan menerima nota aslinya."} confirmLabel="Ya, sudah kembali" onConfirm={() => laku("kembali", {}, "Kendaraan dicatat kembali.")} />
            <ConfirmDialog open={tanya?.aksi === "batalkan"} onClose={() => setTanya(null)} title="Batalkan perjalanan ini?" description="Fakturnya kembali ke daftar yang belum dimuat." cancelLabel="Kembali" tone="negative" confirmLabel="Batalkan perjalanan" reason={{ label: "Alasan", min: 5 }} onConfirm={(a) => laku("batalkan", { alasan: a }, "Perjalanan dibatalkan.")} />
            <ConfirmDialog open={tanya?.aksi === "srb_tidak_diambil"} onClose={() => setTanya(null)} title={`${tanya?.aksi === "srb_tidak_diambil" ? tanya.srb.nomor : ""} tidak jadi diambil?`} cancelLabel="Kembali" confirmLabel="Ya, tidak diambil"
                description="Tanyakan driver dulu. Laporan pengambilan yang masih tertahan di ponselnya akan ditolak. SRB-nya bisa dibawa perjalanan lain selama masih berlaku."
                onConfirm={() => (tanya?.aksi === "srb_tidak_diambil" ? laku("srb", { srbId: tanya.srb.id, pasang: false }, `${tanya.srb.nomor} tidak jadi diambil.`) : undefined)} />
            <ConfirmDialog open={tanya?.aksi === "batal_hasil"} onClose={() => setTanya(null)} title={`Batalkan hasil ${tanya?.aksi === "batal_hasil" ? tanya.nota.nomor : ""}?`} description="Hasil, hitungan barang, dan status notanya dikosongkan supaya bisa dicatat ulang. Isi lamanya tetap di riwayat." cancelLabel="Kembali" tone="negative" confirmLabel="Batalkan hasil" reason={{ label: "Alasan", min: 10 }}
                onConfirm={(a) => (tanya?.aksi === "batal_hasil" ? laku("batal_hasil", { id: tanya.nota.id, alasan: a }, `Hasil ${tanya.nota.nomor} dibatalkan.`) : undefined)} />
            <ConfirmDialog open={tanya?.aksi === "tutup"} onClose={() => setTanya(null)} title={p.halangan.length ? "Tutup dengan pengecualian?" : "Tutup perjalanan ini?"} tone={p.halangan.length ? "negative" : "primary"} confirmLabel={p.halangan.length ? "Tutup dengan pengecualian" : "Tutup perjalanan"}
                description={p.halangan.length ? "Masih ada yang belum beres. Tutup hanya bila memang tidak bisa dibereskan sekarang; sisanya tersimpan bersama nama penanggung jawabnya." : "Semua nota ada hasilnya, barang kembali cocok, nota asli sudah kembali, dan uang COD sudah di Kasir."}
                confirmDisabled={p.halangan.length ? (pj.trim().length < 3 ? "Isi penanggung jawab" : alasan.trim().length < 15 ? "Tulis alasan (minimal 15 huruf)" : undefined) : undefined}
                onConfirm={() => laku("tutup", p.halangan.length ? { kecuali: { penanggungJawab: pj, alasan } } : {}, "Perjalanan ditutup.")}>
                {p.halangan.length > 0 && <div className="grid gap-3">
                    <ul className="fi-small" style={{ margin: 0, paddingLeft: 18 }}>{p.halangan.map((h) => <li key={h.kunci}>{h.label}: {h.jumlah}</li>)}</ul>
                    <FormField label="Penanggung jawab" required>{(a) => <input {...a} className="fi-input" maxLength={100} value={pj} onChange={(e) => setPj(e.target.value)} />}</FormField>
                    <FormField label="Alasan" required>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>
                </div>}
            </ConfirmDialog>
        </div>
    );
}

function IsiNota({ n, uang }: { n: NotaRinci; uang: string }) {
    return (
        <div className="grid gap-2" style={{ padding: "8px 12px" }}>
            <KeyValues align="start" items={[...(n.alamat ? [["Alamat", n.alamat] as [string, string]] : []), ["Batas kirim", tanggalPendek(n.batas)], ...(n.hasil === "menunggu" ? [] : [["Dicatat", `${waktuWita(n.kejadianPada)} WITA oleh ${n.dicatatNama}`] as [string, string]]), ...(n.penerima ? [["Penerima", n.penerima] as [string, string]] : []),
                ...(n.alasan ? [["Alasan", alasanTeks(n.alasan)] as [string, string]] : []), ...(n.catatan ? [["Catatan", n.catatan] as [string, string]] : []), ["Nota asli", `${LABEL_NOTA[n.nota]}${n.notaCatatan ? `, ${n.notaCatatan}` : ""}`], ...(uang ? [["COD", uang] as [string, string]] : []), ...(n.tindakCatatan ? [["Tindak lanjut", `${n.tindakCatatan} (${n.tindakNama})`] as [string, string]] : [])]} />
            {n.foto && <a href={fotoKirim(n.foto)} target="_blank" rel="noopener noreferrer">Lihat foto bukti</a>}
            {n.hasil === "sebagian" ? <BarangKurang barang={n.barang.filter((b) => b.diterima === null || b.diterima < b.dikirim)} /> : n.barang.length ? <ul className="fi-small" style={{ margin: 0, paddingLeft: 18 }}>{n.barang.map((b) => <li key={b.baris}>{b.nama}: {angka(b.dikirim)} {b.satuan}</li>)}</ul> : <p className="fi-small fi-muted" style={{ margin: 0 }}>Rincian barang faktur ini belum masuk dari Accurate.</p>}
        </div>
    );
}
