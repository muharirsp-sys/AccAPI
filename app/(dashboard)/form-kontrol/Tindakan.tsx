/*
 * Tujuan: Tugas dan pendampingan Sales (P1.4; owner Q70, Q71, Q1011): SPV/SM membuatnya dari temuan, penanggung jawab melapor, atasan meninjau dengan angka sebelum dan sesudah.
 * Caller: ./tabs/TabKinerja.tsx (dari temuan), ./tabs/TabTindakLanjut.tsx (tim), ../BerandaSales.tsx (milik Sales). Dependensi: /api/form-kontrol/tindakan, lib/analisis-sales, components/fiori, ./lapangan.
 * Main Functions: DaftarTindakan, BuatTindakan. Side Effects: GET + POST tindakan.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, ErrorState, Nama, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { LABEL_BANDING, LABEL_TINDAKAN, TEKS_MAKS, TEKS_MIN, teksUkuran, type AksiTindakan, type Banding, type Potret } from "@/lib/analisis-sales";
import type { Temuan } from "@/lib/kpi-sales";
import type { BarisTindakan } from "@/lib/tindakan-sales-db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { ambilJson, kirimFk, sebabGagal } from "./lapangan";
import { hariIniWita } from "./shared";
import { namaSaja } from "@/lib/nama";

const ALAMAT = "/api/form-kontrol/tindakan";
const geser = (t: string, n: number) => { const d = new Date(`${t}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const NADA: Record<BarisTindakan["status"], Tone> = { terbuka: "info", dikerjakan: "warn", selesai: "pos", dibatalkan: "neu" };
const NADA_BANDING: Record<Banding, Tone> = { membaik: "pos", memburuk: "neg", tetap: "neu", belum_sebanding: "neu" };

function Tanggal({ tenggat, tinjau, setTenggat, setTinjau, label }: { tenggat: string; tinjau: string; setTenggat: (v: string) => void; setTinjau: (v: string) => void; label: string }) {
    return <div className="fi-formgrid">
        <FormField label={label} required>{(a) => <input {...a} type="date" className="fi-input" min={hariIniWita()} value={tenggat} onChange={(e) => setTenggat(e.target.value)} />}</FormField>
        <FormField label="Ditinjau mulai" required error={tinjau && tenggat && tinjau < tenggat ? "Tidak boleh sebelum batas waktu" : undefined}>{(a) => <input {...a} type="date" className="fi-input" min={tenggat || hariIniWita()} value={tinjau} onChange={(e) => setTinjau(e.target.value)} />}</FormField>
    </div>;
}
const kurangTanggal = (tenggat: string, tinjau: string) => (!tenggat || !tinjau ? "Isi batas waktu dan tanggal mulai ditinjau" : tinjau < tenggat ? "Tanggal mulai ditinjau tidak boleh sebelum batas waktu" : undefined);

/** `temuan` null = tugas yang ditulis sendiri. Teks bukti dibaca ulang server, bukan dikirim dari layar. */
export function BuatTindakan({ salesCode, salesName, temuan, onTutup, onSimpan }: { salesCode: string; salesName: string; temuan: Temuan | null; onTutup: () => void; onSimpan: () => void }) {
    const [jenis, setJenis] = useState<"tugas" | "pendampingan">(temuan?.kode === "konversi" ? "pendampingan" : "tugas"), [pic, setPic] = useState(temuan?.kode === "konversi" ? "saya" : "sales");
    const [judul, setJudul] = useState(""), [isi, setIsi] = useState(temuan?.tindakan ?? ""), [tenggat, setTenggat] = useState(() => geser(hariIniWita(), 3)), [tinjau, setTinjau] = useState(() => geser(hariIniWita(), 10));
    const kurang = !temuan && judul.trim().length < TEKS_MIN ? "Tulis judul singkat (minimal 5 huruf)" : isi.trim().length < TEKS_MIN ? "Tulis yang harus dikerjakan (minimal 5 huruf)" : kurangTanggal(tenggat, tinjau);
    return (
        <ConfirmDialog open onClose={onTutup} title={`Tindakan untuk ${namaSaja(salesName)}`} description={temuan ? `${temuan.judul}. ${temuan.isi}` : "Tugas yang Anda tulis sendiri, di luar temuan otomatis."} confirmLabel="Simpan tindakan" confirmDisabled={kurang}
            onConfirm={async () => { await kirimFk(ALAMAT, { salesCode, jenis, temuan: temuan?.kode ?? "", judul, isi, pic, tenggat, tinjauMulai: tinjau }); onSimpan(); }}>
            {!temuan && <FormField label="Judul" required>{(a) => <input {...a} className="fi-input" maxLength={120} value={judul} onChange={(e) => setJudul(e.target.value)} />}</FormField>}
            <div className="fi-formgrid">
                <FormField label="Bentuk" required>{(a) => <select {...a} className="fi-input" value={jenis} onChange={(e) => { const j = e.target.value as typeof jenis; setJenis(j); setPic(j === "pendampingan" ? "saya" : "sales"); }}><option value="tugas">Tugas</option><option value="pendampingan">Pendampingan lapangan</option></select>}</FormField>
                <FormField label="Penanggung jawab" required>{(a) => <select {...a} className="fi-input" value={pic} onChange={(e) => setPic(e.target.value)}><option value="sales">{salesName}</option><option value="saya">Saya sendiri</option><option value="spv">SPV Sales ini</option></select>}</FormField>
            </div>
            <FormField label="Yang harus dikerjakan" required help={pic === "sales" || jenis === "pendampingan" ? `${namaSaja(salesName)} dapat membaca ini. Bukti temuannya tidak ikut ditampilkan.` : `Tidak tampil untuk ${namaSaja(salesName)}.`}>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={TEKS_MAKS} value={isi} onChange={(e) => setIsi(e.target.value)} />}</FormField>
            <Tanggal label={jenis === "pendampingan" ? "Hari pendampingan" : "Batas waktu"} tenggat={tenggat} tinjau={tinjau} setTenggat={(v) => { setTenggat(v); if (tinjau < v) setTinjau(v); }} setTinjau={setTinjau} />
        </ConfirmDialog>
    );
}

const JUDUL_AKSI: Record<AksiTindakan, [string, string]> = { lapor: ["Laporkan hasil", "Kirim hasil"], berhasil: ["Tinjau hasil", "Tandai berhasil"], belum_berhasil: ["Tinjau hasil", "Tutup, belum berhasil"], lanjutkan: ["Tinjau hasil", "Lanjutkan tugas"], batalkan: ["Batalkan tindakan", "Batalkan tindakan"] };
function Aksi({ t, awal, onTutup, onSimpan }: { t: BarisTindakan; awal: AksiTindakan; onTutup: () => void; onSimpan: () => void }) {
    const [aksi, setAksi] = useState(awal), [catatan, setCatatan] = useState(""), [tenggat, setTenggat] = useState(() => geser(hariIniWita(), 7)), [tinjau, setTinjau] = useState(() => geser(hariIniWita(), 14)), meninjau = awal === "berhasil";
    const [load] = useLoad(useCallback(async (): Promise<Load<{ angka: Potret | null; banding: Banding } | null>> => {
        if (!meninjau || !t.angkaAwal?.ukuran) return { status: "siap", data: null };
        const r = await ambilJson(`${ALAMAT}?id=${encodeURIComponent(t.id)}`);
        return r.status === 200 && r.data?.ok === true ? { status: "siap", data: r.data as unknown as { angka: Potret | null; banding: Banding } } : { status: "galat", error: sebabGagal(r.status) };
    }, [meninjau, t.id, t.angkaAwal]));
    const kurang = aksi !== "berhasil" && catatan.trim().length < TEKS_MIN ? (aksi === "lapor" ? "Tulis hasilnya (minimal 5 huruf)" : "Tulis alasannya (minimal 5 huruf)") : aksi === "lanjutkan" ? kurangTanggal(tenggat, tinjau) : undefined;
    return (
        <ConfirmDialog open onClose={onTutup} title={JUDUL_AKSI[awal][0]} description={`${namaSaja(t.salesName)}: ${t.judul}`} confirmLabel={JUDUL_AKSI[aksi][1]} cancelLabel="Kembali" tone={aksi === "batalkan" ? "negative" : "primary"} confirmDisabled={kurang} factsAlign="start"
            facts={meninjau ? [["Yang dikerjakan", t.isi], ["Hasil", `${t.hasil ?? ""} (${t.hasilNama ?? ""})`], ...(t.angkaAwal?.ukuran ? [["Saat dibuat", teksUkuran(t.angkaAwal.ukuran)] as [string, string], ["Sekarang", load.data === undefined ? (load.status === "galat" ? "Gagal dibaca" : "Memuat") : `${teksUkuran(load.data?.angka?.ukuran)}, ${LABEL_BANDING[load.data?.banding ?? "belum_sebanding"].toLowerCase()}`] as [string, string]] : [])] : [["Yang dikerjakan", t.isi]]}
            onConfirm={async () => { await kirimFk(ALAMAT, { id: t.id, aksi, catatan, ...(aksi === "lanjutkan" ? { tenggat, tinjauMulai: tinjau } : {}) }); onSimpan(); }}>
            {meninjau && <FormField label="Keputusan" required>{(a) => <select {...a} className="fi-input" value={aksi} onChange={(e) => setAksi(e.target.value as AksiTindakan)}><option value="berhasil">Berhasil</option><option value="lanjutkan">Belum, lanjutkan lagi</option><option value="belum_berhasil">Belum berhasil, tutup</option></select>}</FormField>}
            <FormField label={aksi === "lapor" ? "Hasil di lapangan" : "Catatan"} required={aksi !== "berhasil"}>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={TEKS_MAKS} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
            {aksi === "lanjutkan" && <Tanggal label="Batas waktu baru" tenggat={tenggat} tinjau={tinjau} setTenggat={(v) => { setTenggat(v); if (tinjau < v) setTinjau(v); }} setTinjau={setTinjau} />}
        </ConfirmDialog>
    );
}

const TAMPIL = 10;
/** `judul` = blok Beranda Sales: tidak tampil sama sekali bila tidak ada tindakan. `muat` berubah = daftar dibaca ulang. */
export function DaftarTindakan({ salesCode = "", kosong = "", tanpaIzin, muat = 0, judul }: { salesCode?: string; kosong?: string; tanpaIzin?: string; muat?: number; judul?: string }) {
    const [load, ulang] = useLoad(useCallback(async (): Promise<Load<BarisTindakan[]>> => {
        void muat;
        const r = await ambilJson(salesCode ? `${ALAMAT}?${new URLSearchParams({ salesCode })}` : ALAMAT);
        return r.status === 200 && Array.isArray(r.data?.rows) ? { status: "siap", data: r.data.rows as BarisTindakan[] } : { status: "galat", error: sebabGagal(r.status) };
    }, [salesCode, muat]), { pertahankan: true });
    const [aksi, setAksi] = useState<{ t: BarisTindakan; awal: AksiTindakan } | null>(null), [semua, setSemua] = useState(false);
    if (load.data === undefined) return judul && load.status !== "galat" ? null : load.status === "galat" ? <ErrorState title="Tugas dan pendampingan gagal dimuat" message={load.error} onRetry={ulang} /> : <Skeleton rows={2} label="Memuat tugas dan pendampingan" />;
    const rows = load.data;
    if (rows.length === 0) return judul ? null : <p className="fi-small fi-muted" style={{ margin: 0 }}>Belum ada tugas atau pendampingan. {kosong}</p>;
    const isi = (
        <>
            <ul aria-label="Tugas dan pendampingan" className="fi-dn">{rows.slice(0, semua ? undefined : TAMPIL).map((t) => (
                <li key={t.id} className="fi-dn-aksi">
                    <div>
                        <b style={{ overflowWrap: "anywhere" }}>{t.judul}</b>
                        <span>{t.isi}</span>
                        <span className="fi-small fi-muted">{t.jenis === "pendampingan" ? "Pendampingan" : "Tugas"} untuk <Nama>{t.salesName}</Nama>. Penanggung jawab <Nama>{t.picNama}</Nama>, {t.jenis === "pendampingan" ? "hari" : "batas waktu"} {tanggalPendek(t.tenggat)}{t.putaran > 1 ? `, pengerjaan ke-${t.putaran}` : ""}. Dari {t.dibuatNama}.</span>
                        {t.hasil && <span className="fi-small">Hasil dari {t.hasilNama}: {t.hasil}</span>}
                        {t.angkaAkhir?.ukuran && t.angkaAwal?.ukuran && <span className="fi-small">Angka temuan {teksUkuran(t.angkaAwal.ukuran)} menjadi {teksUkuran(t.angkaAkhir.ukuran)}.</span>}
                        {t.ditinjauNama && <span className="fi-small">{t.status === "dibatalkan" ? "Dibatalkan" : t.putusan === "berhasil" ? "Dinilai berhasil" : "Dinilai belum berhasil"} oleh {t.ditinjauNama}{t.ditinjauNama === t.picNama ? " (penanggung jawabnya sendiri)" : ""}{t.catatanTinjau ? `: ${t.catatanTinjau}` : ""}</span>}
                        {t.riwayat.length > 0 && <details><summary>Hasil sebelumnya</summary><ul className="fi-dn">{t.riwayat.map((r) => <li key={r.putaran}><b>Pengerjaan ke-{r.putaran}, {tanggalPendek(r.pada)}</b><span>{r.hasil}</span><span className="fi-small fi-muted">{r.oleh}: {r.catatan}</span></li>)}</ul></details>}
                    </div>
                    <div className="grid justify-items-start gap-2 sm:justify-items-end">
                        <span className="flex flex-wrap gap-2 sm:justify-end">{t.lewat && <StatusBadge tone="neg">Lewat batas waktu</StatusBadge>}{t.banding && <StatusBadge tone={NADA_BANDING[t.banding]}>{LABEL_BANDING[t.banding]}</StatusBadge>}<StatusBadge tone={NADA[t.status]}>{LABEL_TINDAKAN[t.status]}</StatusBadge></span>
                        <span className="flex flex-wrap gap-2 sm:justify-end">
                            {t.bolehLapor && <Button disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Laporkan hasil ${t.judul}, ${t.salesName}`} onClick={() => setAksi({ t, awal: "lapor" })}>Laporkan hasil</Button>}
                            {t.bolehTinjau && t.status === "dikerjakan" && <Button variant="primary" disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Tinjau ${t.judul}, ${t.salesName}`} onClick={() => setAksi({ t, awal: "berhasil" })}>Tinjau</Button>}
                            {t.bolehTinjau && <Button variant="tertiary" disabled={Boolean(tanpaIzin)} disabledReason={tanpaIzin} aria-label={`Batalkan ${t.judul}, ${t.salesName}`} onClick={() => setAksi({ t, awal: "batalkan" })}>Batalkan</Button>}
                        </span>
                    </div>
                </li>))}</ul>
            {rows.length > TAMPIL && <Button variant="tertiary" aria-expanded={semua} onClick={() => setSemua((v) => !v)}>{semua ? "Ringkas" : `Lihat ${rows.length - TAMPIL} lainnya`}</Button>}
            {aksi && <Aksi key={`${aksi.t.id}|${aksi.awal}`} t={aksi.t} awal={aksi.awal} onTutup={() => setAksi(null)} onSimpan={() => { setAksi(null); ulang(); }} />}
        </>
    );
    return judul ? <section className="fi-home-blk" aria-labelledby="beranda-tindakan"><h2 id="beranda-tindakan" className="fi-title-3">{judul}</h2><div className="fi-panel">{isi}</div></section> : isi;
}
