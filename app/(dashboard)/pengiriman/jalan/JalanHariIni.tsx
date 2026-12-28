/*
 * Tujuan: Layar ponsel driver (owner Q179-Q186): tujuan berikutnya lebih dulu, bukti per nota, barang retur yang diambil, dan yang harus diserahkan saat kembali. Tetap bisa dipakai tanpa sinyal.
 * Caller: ./page.tsx. Dependensi: GET ?jalan=1 + POST berangkat|kembali /api/pengiriman, ./antrean, ../Bukti, components/fiori, lib/form-kontrol/peta, form-kontrol/luring (siapkanLuring).
 * Main Functions: JalanHariIni (default). Side Effects: HTTP, IndexedDB (antrean), localStorage (jam tiba), service worker (halaman dan data terakhir disimpan di ponsel).
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { Button, EmptyState, ErrorState, KeyValues, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, useLoad } from "@/components/fiori/interactive";
import { siapkanLuring } from "@/app/(dashboard)/form-kontrol/luring";
import { urlPeta } from "@/lib/form-kontrol/peta";
import { kembaliBarang, LABEL_COD } from "@/lib/pengiriman/aturan";
import type { NotaRinci, PerjalananDriver, SrbJalan } from "@/lib/pengiriman/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { waktuWita } from "@/lib/tampil";
import { angka, bacaKirim, LencanaHasil, LencanaJalan, rp, tindakKirim } from "../bersama";
import { AmbilRetur, HasilNota, type Laporan } from "../Bukti";
import { antre, buang, cobaLagi, kirimAntrean, useAntrean, type LaporanAntre } from "./antrean";

type Data = { hariIni: string; saya: string; dibaca: string; perjalanan: PerjalananDriver[] };
type Toko = { kunci: string; nama: string; alamat: string; area: string; titik: { lat: number; lng: number } | null; nota: NotaRinci[]; srb: SrbJalan[] };
/** Kode toko tanpa akhiran divisi (sama dengan kodeDasar di server): nota beberapa divisi untuk toko yang sama jadi satu tujuan. */
const kodeToko = (k: string) => (/^[^-]+-[^-]+-.+$/.test(k) ? k.replace(/-[^-]*$/, "") : k);
const susunToko = (p: PerjalananDriver): Toko[] => {
    const m = new Map<string, Toko>(), ambil = (no: string, nama: string) => { const kunci = kodeToko(no), t = m.get(kunci) ?? { kunci, nama, alamat: "", area: "", titik: null, nota: [], srb: [] }; m.set(kunci, t); return t; };
    for (const n of p.nota) { const t = ambil(n.customerNo, n.toko); t.nota.push(n); t.alamat ||= n.alamat; t.area ||= n.area; t.titik ??= n.titik; }
    for (const s of p.srb) ambil(s.customerNo, s.toko).srb.push(s);
    return [...m.values()];
};
const sisaSrb = (s: SrbJalan) => s.status !== "terbit" ? 0 : s.baris.reduce((n, b) => n + Math.max(0, b.disetujui - b.diambil), 0);
const KUNCI_TIBA = "kirim-tiba";
const bacaTiba = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(KUNCI_TIBA) ?? "{}") as Record<string, string>; } catch { return {}; } };

export default function JalanHariIni() {
    /** Yang baru dicatat di layar ini; dikosongkan begitu daftar terbaru terbaca, supaya nota tidak tampak kosong lagi di antaranya. */
    const [baru, setBaru] = useState<Set<string>>(new Set()), [kabar, setKabar] = useState("");
    const [load, ulang] = useLoad(useCallback(async () => { const r = await bacaKirim<Data>("?jalan=1", "Perjalanan gagal dimuat."); if (r.data) setBaru(new Set()); return r; }, []));
    const d = load.data, antrean = useAntrean(d?.saya, ulang), gagal = antrean.filter((l) => l.gagal), menunggu = antrean.length - gagal.length;
    useEffect(() => { siapkanLuring(["/pengiriman/jalan"]); }, []);
    const kepala = (
        <header className="fi-page-head"><div className="fi-page-bar"><h1>Jalan hari ini</h1></div>
            {d && <p>Data terakhir dibaca {waktuWita(d.dibaca)} WITA.</p>}</header>
    );
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Perjalanan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={7} label="Memuat perjalanan" />}</div>;
    const dicatat = (jenis: Laporan["jenis"], id: number) => (baru.has(`${jenis}|${id}`) || antrean.some((l) => l.jenis === jenis && l.acuan === id)) && !gagal.some((l) => l.jenis === jenis && l.acuan === id);
    const simpan = async (l: Laporan) => { await antre(l, d.saya); setBaru((b) => new Set(b).add(`${l.jenis}|${l.acuan}`)); setKabar(""); void kirimAntrean(d.saya).then((n) => { if (n) ulang(); }); };
    return (
        <div className="fi-page" style={{ maxWidth: 720 }}>
            {kepala}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="warn" title="Belum tersambung ke server.">Yang tampil adalah data terakhir. Laporan tetap bisa dicatat dan terkirim saat ada sinyal.</MessageStrip>}
            {menunggu > 0 && <MessageStrip tone="info" title={`${menunggu} laporan tersimpan di ponsel.`}>Terkirim otomatis saat ada sinyal, selama aplikasi ini terbuka. <Button variant="tertiary" onClick={() => void kirimAntrean(d.saya).then((n) => { if (n) ulang(); })}>Kirim sekarang</Button></MessageStrip>}
            {gagal.length > 0 && <Ditolak isi={gagal} />}
            {d.perjalanan.length === 0 ? <EmptyState title="Belum ada perjalanan untuk Anda" message="Perjalanan muncul di sini sesudah petugas distribusi menyusunnya dengan nama Anda." action={<Button onClick={ulang}>Muat ulang</Button>} />
                : d.perjalanan.map((p) => <Jalan key={p.id} p={p} hariIni={d.hariIni} dicatat={dicatat} onSimpan={simpan} onBerubah={(t) => { setKabar(t); ulang(); }} />)}
        </div>
    );
}

/** Q186: isi yang ditolak server tidak hilang; driver membaca sebabnya lalu mengirim ulang atau membuangnya. */
function Ditolak({ isi }: { isi: LaporanAntre[] }) {
    const [hapus, setHapus] = useState<LaporanAntre | null>(null);
    return (
        <Section id="ditolak" title="Perlu diperiksa" subtitle={`${isi.length} laporan belum diterima server`}>
            <div className="fi-sect-in"><ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{isi.map((l) => (
                <li key={l.id} className="grid gap-1" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}><b>{l.judul}</b><span role="alert">{l.gagal}</span>
                    <span className="fi-btnrow"><Button onClick={() => void cobaLagi(l)}>Kirim lagi</Button><Button variant="tertiary" onClick={() => setHapus(l)}>Buang laporan</Button></span></li>))}</ul></div>
            <ConfirmDialog open={hapus !== null} onClose={() => setHapus(null)} title="Buang laporan ini?" description={`Isian dan foto ${hapus?.judul ?? ""} dihapus dari ponsel. Pastikan petugas distribusi sudah tahu hasilnya.`} cancelLabel="Kembali" tone="negative" confirmLabel="Buang laporan" onConfirm={async () => { if (hapus) await buang(hapus.id); setHapus(null); }} />
        </Section>
    );
}

type Buka = { nota: NotaRinci; tiba: string | null } | { srb: SrbJalan } | null;
function Jalan({ p, hariIni, dicatat, onSimpan, onBerubah }: { p: PerjalananDriver; hariIni: string; dicatat: (j: Laporan["jenis"], id: number) => boolean; onSimpan: (l: Laporan) => Promise<void>; onBerubah: (teks: string) => void }) {
    const [buka, setBuka] = useState<Buka>(null), [tanya, setTanya] = useState<"berangkat" | "kembali" | null>(null), [tiba, setTiba] = useState(bacaTiba);
    const beresNota = (n: NotaRinci) => n.hasil !== "menunggu" || dicatat("nota", n.id), beresSrb = (s: SrbJalan) => sisaSrb(s) === 0 || dicatat("srb", s.id), toko = susunToko(p), beres = (t: Toko) => t.nota.every(beresNota) && t.srb.every(beresSrb);
    const sisa = toko.filter((t) => !beres(t)), selesai = toko.filter(beres), disusun = p.status === "disusun", jalan = p.status === "berangkat", judul = `${p.plat}, ${p.tanggal === hariIni ? "hari ini" : tanggalPendek(p.tanggal)}`;
    const kunciTiba = (t: Toko) => `${p.id}|${t.kunci}`;
    const catatTiba = (t: Toko) => { const x = { ...Object.fromEntries(Object.entries(tiba).filter(([k]) => k.startsWith(`${p.id}|`))), [kunciTiba(t)]: new Date().toISOString() }; setTiba(x); try { localStorage.setItem(KUNCI_TIBA, JSON.stringify(x)); } catch { /* penyimpanan penuh: jam tiba hanya berlaku selama layar ini terbuka */ } };
    const isi = (t: Toko) => (
        <div className="grid gap-3">
            {t.alamat && <span className="fi-small">{t.alamat}</span>}
            <span className="fi-btnrow"><a className="fi-btn fi-btn--secondary" href={urlPeta({ custCode: t.kunci, custName: t.nama, alamat: t.alamat, lat: t.titik?.lat, lng: t.titik?.lng })} target="_blank" rel="noopener noreferrer"><MapPin className="fi-icon" aria-hidden />Buka peta</a>
                {jalan && !beres(t) && (tiba[kunciTiba(t)] ? <span className="fi-small">Tiba {waktuWita(tiba[kunciTiba(t)])} WITA</span> : <Button onClick={() => catatTiba(t)}>Tiba di toko</Button>)}</span>
            <ul aria-label={`Nota ${t.nama}`} style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {t.nota.map((n) => (
                    <li key={n.id} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                        <span className="flex flex-wrap items-center justify-between gap-2"><span><b>{n.nomor}</b><span className="fi-codes">{n.divisi}</span></span>{n.hasil !== "menunggu" ? <LencanaHasil h={n.hasil} /> : dicatat("nota", n.id) ? <StatusBadge tone="info">Sudah dicatat</StatusBadge> : null}</span>
                        <span className="fi-small">{rp(n.nilai)}{n.barang.length ? `, ${n.barang.length} jenis barang` : ""}{n.cod ? ". Boleh menerima uang" : ""}</span>
                        {n.barang.length > 0 && <details><summary className="fi-small" style={{ minHeight: 44, lineHeight: "44px", cursor: "pointer" }}>Lihat barang</summary><ul className="fi-small" style={{ margin: "4px 0 0", paddingLeft: 18 }}>{n.barang.map((b) => <li key={b.baris}>{b.nama}: {angka(b.dikirim)} {b.satuan}</li>)}</ul></details>}
                        {!disusun && !beresNota(n) && <span className="fi-btnrow"><Button variant="primary" onClick={() => setBuka({ nota: n, tiba: tiba[kunciTiba(t)] ?? null })} aria-label={`Catat hasil ${n.nomor}`}>Catat hasil</Button></span>}
                    </li>))}
                {t.srb.map((s) => (
                    <li key={`s${s.id}`} className="grid gap-2" style={{ borderTop: "1px solid var(--line)", padding: "12px 0" }}>
                        <span className="flex flex-wrap items-center justify-between gap-2"><span><b>Ambil retur</b><span className="fi-codes">{s.nomor}, {s.principle}</span></span>{beresSrb(s) && <StatusBadge tone="info">Sudah dicatat</StatusBadge>}</span>
                        <ul className="fi-small" style={{ margin: 0, paddingLeft: 18 }}>{s.baris.map((b) => <li key={b.returId}>{b.nama}: {angka(Math.max(0, b.disetujui - b.diambil))} {b.satuan}</li>)}</ul>
                        {!disusun && !beresSrb(s) && <span className="fi-btnrow"><Button onClick={() => setBuka({ srb: s })} aria-label={`Ambil retur ${s.nomor}`}>Catat pengambilan</Button></span>}
                    </li>))}
            </ul>
        </div>
    );
    const lipat = (t: Toko) => <details key={t.kunci} style={{ borderTop: "1px solid var(--line)" }}><summary className="flex items-center justify-between gap-2" style={{ minHeight: 48, cursor: "pointer" }}><b style={{ overflowWrap: "anywhere" }}>{t.nama}</b><span className="fi-small">{[t.nota.length && `${t.nota.length} nota`, t.srb.length && `${t.srb.length} retur`].filter(Boolean).join(", ")}</span></summary>{isi(t)}</details>;
    const cod = p.nota.filter((n) => (n.codNominal ?? 0) > 0 && !n.codKasirPada), balik = p.nota.flatMap((n) => n.barang.filter((b) => kembaliBarang(b)).map((b) => ({ k: `${n.id}|${b.baris}`, teks: `${b.nama}: ${angka(kembaliBarang(b)!)} ${b.satuan}` }))), retur = p.srb.flatMap((s) => s.baris.filter((b) => b.belumDiperiksa > 0).map((b) => ({ k: b.returId, teks: `${b.nama} (${s.nomor})` })));
    const serah = [...cod.map((n) => ({ k: `c${n.id}`, teks: `${n.nomor}: ${rp(n.codNominal ?? 0)} ${LABEL_COD[n.codMetode ?? "tunai"].toLowerCase()}` })), ...balik, ...retur];
    return (
        <>
            <div className="fi-panel">
                <span className="flex flex-wrap items-center justify-between gap-2"><h2 style={{ margin: 0 }}>{judul}</h2><LencanaJalan s={p.status} /></span>
                <span>{selesai.length} dari {toko.length} toko selesai</span>
                <progress className="fi-progress" style={{ maxWidth: "none" }} value={selesai.length} max={Math.max(1, toko.length)} aria-label="Toko yang sudah selesai" />
                {p.siap?.halangan ? <MessageStrip tone="warn" title="Belum boleh dipakai.">{p.siap.halangan}</MessageStrip> : p.siap && p.tanggal === hariIni && p.siap.cek !== hariIni && <MessageStrip tone="info" title="Kendaraan belum diperiksa hari ini."><a href="/saya?bagian=barang">Periksa sebelum berangkat</a></MessageStrip>}
                <span className="fi-btnrow">
                    {disusun && <Button variant="primary" disabled={p.tanggal > hariIni || toko.length === 0 || Boolean(p.siap?.halangan)} disabledReason={toko.length === 0 ? "Muatannya belum disusun petugas" : p.tanggal > hariIni ? "Berangkatnya baru besok" : "Kendaraannya belum boleh dipakai"} onClick={() => setTanya("berangkat")}>Berangkat</Button>}
                    {jalan && <Button variant={sisa.length ? "secondary" : "primary"} onClick={() => setTanya("kembali")}>Sudah kembali di gudang</Button>}
                    <a className="fi-btn fi-btn--tertiary" href={`/api/pengiriman/cetak?perjalanan=${p.id}`} target="_blank" rel="noopener noreferrer">Daftar muatan</a>
                </span>
            </div>
            {p.status === "kembali" && <Section id={`serah-${p.id}`} title="Serahkan ke kantor">
                <div className="fi-sect-in">
                    <KeyValues align="start" items={[["Nota asli", `${p.nota.filter((n) => n.nota === "dibawa").length} lembar ke gudang`], ["Uang COD", cod.length ? `${rp(cod.reduce((n, x) => n + (x.codNominal ?? 0), 0))} ke Kasir` : "Tidak ada"], ["Barang kembali", balik.length ? `${balik.length} jenis ke gudang` : "Tidak ada"], ["Barang retur", retur.length ? `${retur.length} jenis ke gudang` : "Tidak ada"]]} />
                    {serah.length > 0 && <ul className="fi-small" style={{ margin: 0, paddingLeft: 18 }}>{serah.map((x) => <li key={x.k}>{x.teks}</li>)}</ul>}
                </div></Section>}
            {sisa.length > 0 && !disusun && <Section id={`berikut-${p.id}`} title={jalan ? "Tujuan berikutnya" : "Belum ada hasilnya"} subtitle={sisa[0].area || undefined}><div className="fi-sect-in"><b style={{ overflowWrap: "anywhere" }}>{sisa[0].nama}</b>{isi(sisa[0])}</div></Section>}
            {(disusun ? sisa.length > 0 : sisa.length > 1) && <Section id={`sesudah-${p.id}`} title={disusun ? "Yang akan dikunjungi" : "Sesudahnya"} subtitle={`${disusun ? sisa.length : sisa.length - 1} toko`}><div className="fi-sect-in" style={{ gap: 0 }}>{(disusun ? sisa : sisa.slice(1)).map(lipat)}</div></Section>}
            {selesai.length > 0 && <Section id={`selesai-${p.id}`} title="Sudah selesai" subtitle={`${selesai.length} toko`}><div className="fi-sect-in" style={{ gap: 0 }}>{selesai.map(lipat)}</div></Section>}
            {buka && "nota" in buka && <HasilNota nota={buka.nota} tiba={buka.tiba} onTutup={() => setBuka(null)} onSimpan={async (l) => { await onSimpan(l); setBuka(null); }} />}
            {buka && "srb" in buka && <AmbilRetur srb={buka.srb} perjalananId={p.id} onTutup={() => setBuka(null)} onSimpan={async (l) => { await onSimpan(l); setBuka(null); }} />}
            <ConfirmDialog open={tanya === "berangkat"} onClose={() => setTanya(null)} title="Berangkat sekarang?" description="Pastikan barang dan nota di kendaraan sudah sama dengan daftar muatan. Sesudah berangkat, muatannya tidak bisa diubah." facts={[["Toko", angka(toko.length)], ["Nota", angka(p.nota.length)]]} confirmLabel="Berangkat" onConfirm={async () => { await tindakKirim("berangkat", { id: p.id }); setTanya(null); onBerubah("Selamat jalan. Hasil tiap nota bisa dicatat walau tanpa sinyal."); }} />
            <ConfirmDialog open={tanya === "kembali"} onClose={() => setTanya(null)} title="Sudah kembali di gudang?" description={sisa.length ? `${sisa.length} toko belum ada hasilnya. Hasilnya masih bisa dicatat sesudah ini.` : "Serahkan barang kembali dan nota asli ke gudang, dan uang COD ke Kasir."} confirmLabel="Sudah kembali" onConfirm={async () => { await tindakKirim("kembali", { id: p.id }); setTanya(null); onBerubah("Perjalanan dicatat kembali."); }} />
        </>
    );
}
