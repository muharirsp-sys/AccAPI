/*
 * Tujuan: Kunjungan susulan di layar (owner 23 Des 2026; Q975). KunjunganTertahan = sebab + tindakan Sales atas kunjungan yang ditolak dan masih di
 *   ponsel (tanggal berapa pun: layar kunjungan hari lampau tidak bisa dibuka Sales lagi). SusulanSales = status kiriman milik Sales di atas rutenya; SusulanSpv = pemeriksaan SPV:
 *   langkah, foto, jam ponsel, jam tiba, bukti yang kurang, dan uangnya, lalu sahkan atau tolak. Mengesahkan uang = memilih dulu pelunasan Accurate mana
 *   yang berasal dari uang itu (dibaca langsung), supaya uang yang sama tidak dihitung dua kali dan uang lain tidak ikut terhitung.
 * Caller: tabs/TabAo.tsx (Sales), visit/[custCode]/Kunjungan.tsx (KunjunganTertahan), tabs/TabTindakLanjut.tsx (SPV/SM/Admin). Dependensi: GET (?pelunasan=) dan POST /api/form-kontrol/susulan, lib/form-kontrol/susulan.
 * Main Functions: KunjunganTertahan, SusulanSales, SusulanSpv. Side Effects: HTTP baca + putusan; antrean ponsel dikirim atau dihapus.
 */
"use client";

import { useEffect, useState } from "react";
import { Button, EmptyState, ErrorState, MessageStrip, Section, Skeleton, StatusBadge, type Tone, Nama } from "@/components/fiori/core";
import { ConfirmDialog, useLoad, type Load } from "@/components/fiori/interactive";
import { SUSULAN_COBA_LAGI, type ItemLuring } from "@/lib/form-kontrol/luring";
import { LABEL_JALUR, bagianDiposting, bolehBuangAntrean, uangLangkah, type FakturSusulan } from "@/lib/form-kontrol/susulan";
import type { BarisSusulan, LangkahTampil } from "@/lib/form-kontrol/susulan-db";
import { labelAlasanTagih } from "@/lib/form-kontrol/constants";
import { labelAlasanTelepon, teksTelepon } from "@/lib/form-kontrol/telepon";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { LURING_BERUBAH, buangAntreanKunjungan, kirimSusulan, tanggalKunci } from "./luring";
import { ambilJson, kirimFk, sebabGagal } from "./lapangan";
import { hariIniWita } from "./shared";
import { namaSaja } from "@/lib/nama";

type Data = { rows: BarisSusulan[]; bolehPutus: boolean; saya: string };
const STATUS: Record<string, { label: string; tone: Tone }> = { menunggu: { label: "Menunggu SPV", tone: "warn" }, disahkan: { label: "Disetujui", tone: "pos" }, ditolak: { label: "Ditolak", tone: "neg" } };
const HASIL: Record<string, string> = { tersimpan: "tersimpan", sudah_ada: "sudah ada di server, tidak diganti", tanpa_tagih: "tersimpan tanpa uang", gagal: "belum tersimpan" };
const jam = (iso: string | null) => iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Makassar", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "tidak terbaca";
const KEADAAN: Record<LangkahTampil["keadaan"], string> = { baru: "", ganti: "Lebih baru dari yang ada di server, jadi menggantikannya.", uang_saja: "Hasil kunjungan sudah ada di server. Yang ditambahkan hanya uangnya.",
    sudah_ada: "Sudah ada di server, tidak diganti.", beda_uang: "Uangnya berbeda dari yang sudah ada di server.", diganti: "Diganti kiriman sesudahnya." };
const ambil = async (): Promise<Load<Data>> => {
    const r = await ambilJson("/api/form-kontrol/susulan");
    return r.status === 200 && Array.isArray(r.data?.rows) ? { status: "siap", data: r.data as unknown as Data } : { status: "galat", error: sebabGagal(r.status) };
};

const AKSI_ANTREAN = {
    spv: { kirim: true, judul: "Kirim kunjungan ini ke SPV?", tombol: "Kirim ke SPV", isi: "Semua langkah dan foto yang tersimpan di ponsel dikirim apa adanya. Kunjungan tercatat sesudah SPV menyetujuinya." },
    tanpaFoto: { kirim: true, judul: "Kirim tanpa foto yang ditolak?", tombol: "Kirim tanpa foto", isi: "Foto yang ditolak server tidak ikut terkirim, dan SPV melihat bahwa fotonya tidak ada. Foto lain tetap terkirim." },
    hapus: { kirim: false, judul: "Hapus kunjungan ini dari ponsel?", tombol: "Hapus dari ponsel", isi: "Server tidak menerima kunjungan ini. Catat dulu di formulir F02 (dan F17 bila ada uang), serahkan ke SPV, baru hapus." },
    buang: { kirim: false, judul: "Buang isian dan ulangi kunjungan?", tombol: "Buang dan ulangi", isi: "Langkah yang belum terkirim dihapus dari ponsel. Anda mengisinya lagi dari awal." },
} as const;
/** Satu kunjungan yang tertahan di ponsel. `nama` = tampil di layar Rute (banyak toko); `antrean` = kiriman kunjungan itu saja. */
export function KunjunganTertahan({ kunci, antrean, nama, sesudah }: { kunci: string; antrean: ItemLuring[]; nama?: string; sesudah?: () => void }) {
    const [aksi, setAksi] = useState<keyof typeof AKSI_ANTREAN | null>(null);
    const gagal = antrean.find((x) => x.gagal)?.gagal, tanggal = tanggalKunci(kunci), toko = nama ? `${nama} (${tanggalPendek(tanggal)})` : "";
    if (!gagal) return null;
    const cobaLagi = gagal.kode === SUSULAN_COBA_LAGI;
    const tombol = (a: keyof typeof AKSI_ANTREAN) => <Button variant={a === "spv" ? undefined : "tertiary"} onClick={() => setAksi(a)} aria-label={toko ? `${AKSI_ANTREAN[a].tombol}: ${toko}` : undefined}>{AKSI_ANTREAN[a].tombol}</Button>;
    return (
        <>
            <MessageStrip tone={cobaLagi ? "warn" : "neg"} title={`${toko && `${toko}: `}${cobaLagi ? "Server belum bisa menerima kunjungan ini." : "Kiriman tanpa sinyal ditolak server."}`}>
                {cobaLagi ? "Isian dan foto aman di ponsel, dan dikirim lagi otomatis selama aplikasi terbuka. " : <>{gagal.pesan} Langkah sesudahnya untuk toko ini ikut tertahan.{" "}</>}
                {tombol("spv")}
                {gagal.kode?.endsWith("FOTO_DITOLAK") && tombol("tanpaFoto")}
                {bolehBuangAntrean(antrean, tanggal, hariIniWita()) ? tombol("buang") : gagal.kode?.startsWith("SUSULAN_") && !cobaLagi && tombol("hapus")}
            </MessageStrip>
            {aksi && <ConfirmDialog open onClose={() => setAksi(null)} tone={AKSI_ANTREAN[aksi].kirim ? "primary" : "negative"} title={AKSI_ANTREAN[aksi].judul}
                description={`${toko && `${toko}. `}${AKSI_ANTREAN[aksi].isi}`} confirmLabel={AKSI_ANTREAN[aksi].tombol}
                onConfirm={async () => {
                    await (AKSI_ANTREAN[aksi].kirim ? kirimSusulan(kunci, aksi === "tanpaFoto") : buangAntreanKunjungan(kunci));
                    setAksi(null);
                    sesudah?.();
                }} />}
        </>
    );
}

/** Status kiriman susulan milik akun ini. Gagal dibaca = tidak tampil (rute tetap jalan). */
export function SusulanSales() {
    const [load, ulang] = useLoad(ambil);
    useEffect(() => { window.addEventListener(LURING_BERUBAH, ulang); return () => window.removeEventListener(LURING_BERUBAH, ulang); }, [ulang]);
    const rows = load.data?.rows ?? [], tunggu = rows.filter((r) => r.status === "menunggu"), tolak = rows.filter((r) => r.status === "ditolak");
    return (
        <>
            {tunggu.length > 0 && <MessageStrip tone="info" title={`${tunggu.length} kunjungan menunggu pemeriksaan SPV.`}>{tunggu.map((r) => `${namaSaja(r.custName)} (${tanggalPendek(r.tanggal)})`).join(", ")}. Tidak perlu diisi ulang.</MessageStrip>}
            {tolak.map((r) => <MessageStrip key={r.id} tone="neg" title={`Kunjungan ${namaSaja(r.custName)} ${tanggalPendek(r.tanggal)} ditolak SPV.`}>{r.catatan}</MessageStrip>)}
        </>
    );
}

/** Isi satu langkah dalam kalimat pendek + tautan fotonya. */
function IsiLangkah({ l, menunggu }: { l: LangkahTampil; menunggu: boolean }) {
    const b = l.body, t = b.tagihan as { status?: string; alasan?: string; cara?: string; fotoUrl?: string } | null | undefined;
    const foto = [b.photoUrl, t?.fotoUrl].filter((x): x is string => typeof x === "string" && x.startsWith("/api/uploads/"));
    const tawar = Array.isArray(b.itemSuper) ? b.itemSuper as { dipesan?: unknown }[] : [];
    const isi = l.jalur === "stok" ? (typeof b.lewat === "string" && b.lewat ? `Dilewati: ${b.lewat}` : `${Array.isArray(b.stok) ? b.stok.length : 0} barang`)
        : l.jalur === "telepon" ? (b.belum ? `Belum dapat: ${labelAlasanTelepon(b.belum)}` : teksTelepon(String(b.nomor ?? "")))
        : l.jalur === "tawaran" ? `${tawar.length} barang ditawarkan, ${tawar.filter((x) => x?.dipesan === true).length} dipesan`
        : l.jalur === "ao-control" ? [b.cekOutlet ? "Cek outlet" : b.status === "ordered" ? "ORDER" : `Tidak order${b.noOrderReasonCode ? ` (${String(b.noOrderReasonCode)})` : ""}`, typeof b.noOrderNote === "string" ? b.noOrderNote : "",
            t?.status === "tertagih" ? `Tertagih ${rupiah(uangLangkah(l))}${t.cara ? `, ${t.cara}` : ""}` : t?.status ? `Tidak tertagih: ${labelAlasanTagih(t.alasan)}` : ""].filter(Boolean).join(". ")
        : [typeof b.lat === "number" && typeof b.lng === "number" ? `${b.lat.toFixed(5)}, ${b.lng.toFixed(5)}` : "tanpa lokasi", typeof b.alasanLuarRadius === "string" ? b.alasanLuarRadius : ""].filter(Boolean).join(". ");
    return (
        <li className="fi-small" style={{ overflowWrap: "anywhere" }}>
            <b>{LABEL_JALUR[l.jalur]}</b> {jam(typeof b.waktuPerangkat === "string" ? b.waktuPerangkat : l.dibuatPada || null)}: {isi}
            {foto.map((f, i) => <span key={f}> <a href={f} target="_blank" rel="noopener noreferrer">Foto{foto.length > 1 ? ` ${i + 1}` : ""}</a></span>)}
            {l.fotoHilang && <span style={{ color: "var(--neg)" }}> Foto tidak ikut terkirim.</span>}
            {l.tolak && <span className="fi-muted"> Ditolak server: {l.tolak}</span>}
            {(menunggu || l.keadaan === "diganti") && KEADAAN[l.keadaan] && <span className="fi-muted"> {KEADAAN[l.keadaan]}</span>}
        </li>
    );
}

type Pelunasan = { status: "memuat" } | { status: "galat"; error: string } | { status: "siap"; faktur: FakturSusulan[] };
const semuaKunci = (f: readonly FakturSusulan[]) => f.flatMap((x) => x.pelunasan.map((p) => p.kunci));
/** Pelunasan sejak hari kunjungan per nota; SPV mencentang yang berasal dari uang ini. Sisanya tetap menunggu posting Incaso. */
function PilihPelunasan({ p, tanggal, milik, ubah, ulang }: { p: Pelunasan; tanggal: string; milik: readonly string[]; ubah: (m: string[]) => void; ulang: () => void }) {
    if (p.status === "memuat") return <p className="fi-small fi-subtle" role="status">Membaca pelunasan nota dari Accurate…</p>;
    if (p.status === "galat") return <MessageStrip tone="warn" title="Pelunasan belum terbaca.">{p.error} <Button variant="tertiary" onClick={ulang}>Coba lagi</Button></MessageStrip>;
    const sudah = bagianDiposting(p.faktur, { dilihat: semuaKunci(p.faktur), milik: [...milik] });
    return <>{p.faktur.map((f) => (
        <fieldset key={f.fakturId} className="grid gap-1" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="fi-small" style={{ fontWeight: 600, overflowWrap: "anywhere" }}>Nota {f.nomor}: uang kunjungan ini {rupiah(f.nominal)}, sisa di Accurate {rupiah(f.sisa)}</legend>
            {f.pelunasan.length > 0 && <p className="fi-small" style={{ margin: 0 }}>Centang pelunasan yang berasal dari uang ini. Biarkan kosong bila dari pembayaran lain.</p>}
            {f.pelunasan.map((x) => (
                <label key={x.kunci} className="flex items-center gap-2 fi-small" style={{ minHeight: 44 }}>
                    <input type="checkbox" checked={milik.includes(x.kunci)} onChange={(e) => ubah(e.target.checked ? [...milik, x.kunci] : milik.filter((k) => k !== x.kunci))} style={{ width: 20, height: 20 }} />
                    <span style={{ overflowWrap: "anywhere" }}>{x.nomor} · {tanggalPendek(x.tanggal)}{x.cara ? ` · ${x.cara}` : ""} · {rupiah(x.nilai)}{x.dipakai && <b> · sudah dicentang untuk kunjungan {x.dipakai}</b>}</span>
                </label>))}
            <p className="fi-small fi-muted" style={{ margin: 0 }}>{f.pelunasan.length === 0 ? `Belum ada pelunasan sejak ${tanggalPendek(tanggal)}. ` : ""}Dicatat menunggu posting Incaso: {rupiah(f.nominal - (sudah?.get(f.fakturId) ?? 0))}.</p>
        </fieldset>))}</>;
}

export function SusulanSpv() {
    const [load, ulang] = useLoad(ambil);
    const [putus, setPutus] = useState<{ r: BarisSusulan; aksi: "sahkan" | "tanpaTagih" | "tolak"; pel?: Pelunasan } | null>(null);
    const [milik, setMilik] = useState<string[]>([]);
    /** Mengesahkan kunjungan beruang: pelunasannya dibaca saat dialog dibuka, bukan dari daftar yang bisa sudah lama. */
    const sahkan = async (r: BarisSusulan) => {
        setMilik([]);
        setPutus({ r, aksi: "sahkan", ...(r.uang.length ? { pel: { status: "memuat" } } : {}) });
        if (!r.uang.length) return;
        const j = await ambilJson(`/api/form-kontrol/susulan?pelunasan=${encodeURIComponent(r.id)}`);
        const pel: Pelunasan = j.status === 200 && Array.isArray(j.data?.faktur) ? { status: "siap", faktur: j.data.faktur as FakturSusulan[] }
            : { status: "galat", error: typeof j.data?.error === "string" ? j.data.error : sebabGagal(j.status) };
        setPutus((x) => (x?.r.id === r.id && x.aksi === "sahkan" ? { ...x, pel } : x));
    };
    const [sisa, setSisa] = useState("");
    const rows = load.data?.rows ?? [], tunggu = rows.filter((r) => r.status === "menunggu");
    return (
        <Section id="susulan" title="Kunjungan susulan" subtitle={!load.data ? undefined : tunggu.length > 0 ? `${tunggu.length} menunggu pemeriksaan` : "Tidak ada yang menunggu"}>
            <div className="fi-sect-in">
                {sisa && <MessageStrip tone="warn" title="Sebagian langkah belum tersimpan." onClose={() => setSisa("")}>{sisa}</MessageStrip>}
                {!load.data ? (load.status === "galat" ? <ErrorState title="Kunjungan susulan gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={2} label="Memuat kunjungan susulan" />)
                    : rows.length === 0 ? <EmptyState title="Belum ada kunjungan susulan" /> : (
                    <ul aria-label="Kunjungan susulan" style={{ listStyle: "none", margin: 0, padding: 0 }}>{rows.map((r) => (
                        <li key={r.id} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0"><b style={{ overflowWrap: "anywhere" }}><Nama tanpaKode>{r.custName}</Nama></b>
                                    <span className="fi-codes">{r.custCode} · {r.principle} · <Nama>{r.salesName}</Nama> · {tanggalPendek(r.tanggal)}</span>
                                    <span className="fi-small fi-muted">Kejadian {jam(r.kejadianPada)}, tiba di server {jam(r.diterimaPada)} WITA. {r.sebab === "lewat_hari" ? "Terkirim sesudah hari kunjungan lewat." : "Ditolak server pada hari kunjungan."}</span></div>
                                <StatusBadge tone={STATUS[r.status]?.tone ?? "neu"}>{STATUS[r.status]?.label ?? r.status}</StatusBadge>
                            </div>
                            <ul className="grid gap-1" style={{ margin: 0, paddingLeft: "1.1rem" }}>{r.langkah.map((l, i) => <IsiLangkah key={i} l={l} menunggu={r.status === "menunggu"} />)}</ul>
                            {r.uang.map((u) => <p key={u.fakturId} className="fi-small" style={{ margin: 0, overflowWrap: "anywhere" }}>Nota {u.nomor}: diterima <b>{rupiah(u.nominal)}</b>.</p>)}
                            {r.uangServer !== null && <p className="fi-small" style={{ margin: 0 }}>Di server sekarang tertagih <b>{rupiah(r.uangServer)}</b> untuk kunjungan ini.</p>}
                            {r.kurang.length > 0 && <p className="fi-small" style={{ margin: 0, color: "var(--neg)" }}>Bukti kurang: {r.kurang.join(", ")}. Tulis alasan bila tetap disetujui.</p>}
                            {r.hasil && r.hasil.length > 0 && <p className="fi-small fi-muted" style={{ margin: 0 }}>{r.status === "menunggu" ? "Percobaan terakhir: " : ""}{r.hasil.map((h) => `${LABEL_JALUR[h.jalur]} ${HASIL[h.hasil]}${h.pesan ? ` (${h.pesan})` : ""}`).join("; ")}</p>}
                            {r.diputusNama && <p className="fi-small fi-muted" style={{ margin: 0 }}>{r.diputusNama}, {jam(r.diputusPada)}{r.catatan ? `: ${r.catatan}` : ""}</p>}
                            {r.status === "menunggu" && load.data?.bolehPutus && (r.dibuatOleh === load.data.saya
                                ? <p className="fi-small fi-muted" style={{ margin: 0 }}>Kiriman Anda sendiri. Pemeriksanya harus orang lain.</p>
                                : <div className="flex flex-wrap gap-2">
                                    <Button variant="primary" onClick={() => void sahkan(r)} aria-label={`Setujui kunjungan ${r.custName}`}>Setujui</Button>
                                    {(r.uang.length > 0 || r.langkah.some((l) => l.keadaan === "beda_uang")) && <Button onClick={() => setPutus({ r, aksi: "tanpaTagih" })} aria-label={`Setujui tanpa uang ${r.custName}`}>Setujui tanpa uang</Button>}
                                    <Button variant="tertiary" onClick={() => setPutus({ r, aksi: "tolak" })} aria-label={`Tolak kunjungan ${r.custName}`}>Tolak</Button>
                                </div>)}
                        </li>))}</ul>
                )}
            </div>
            <ConfirmDialog open={putus !== null} onClose={() => setPutus(null)} tone={putus?.aksi === "tolak" ? "negative" : "primary"}
                title={putus?.aksi === "tolak" ? `Tolak kunjungan ${namaSaja(putus.r.custName)}?` : `Setujui kunjungan ${namaSaja(putus?.r.custName ?? "")}?`}
                description={putus?.aksi === "tolak" ? `${putus.r.hasil?.some((h) => h.hasil === "tersimpan") ? "Langkah yang sudah tersimpan pada percobaan sebelumnya tetap tercatat; sisanya tidak dicatat." : "Kunjungan tidak dicatat."} Kiriman dan fotonya tetap tersimpan.` : putus?.aksi === "tanpaTagih" ? "Kunjungan dicatat tanpa hasil tagihnya. Cek uangnya bersama Kasir dan Incaso."
                    : "Kunjungan dicatat pada tanggal dan jam kejadiannya."}
                confirmLabel={putus?.aksi === "tolak" ? "Tolak" : putus?.aksi === "tanpaTagih" ? "Setujui tanpa uang" : "Setujui"} reason={putus && (putus.aksi !== "sahkan" || putus.r.kurang.length > 0) ? { label: "Alasan", min: 5 } : undefined}
                confirmDisabled={putus?.pel?.status === "memuat" ? "Tunggu pelunasan terbaca" : putus?.pel?.status === "galat" ? "Pelunasan belum terbaca" : undefined}
                onConfirm={async (alasan) => {
                    if (!putus) return;
                    const h = await kirimFk("/api/form-kontrol/susulan", { id: putus.r.id, versi: putus.r.diterimaPada, putusan: putus.aksi === "tolak" ? "ditolak" : "disahkan", catatan: alasan || null, tanpaTagih: putus.aksi === "tanpaTagih",
                        pelunasan: putus.pel?.status === "siap" ? { dilihat: semuaKunci(putus.pel.faktur), milik } : null });
                    setSisa(h.status === "menunggu" ? `${namaSaja(putus.r.custName)}: lihat sebabnya di baris itu, lalu setujui lagi atau tolak.` : "");
                    setPutus(null); ulang();
                }}>
                {putus?.pel && <PilihPelunasan p={putus.pel} tanggal={putus.r.tanggal} milik={milik} ubah={setMilik} ulang={() => void sahkan(putus.r)} />}
            </ConfirmDialog>
        </Section>
    );
}
