/*
 * Tujuan: Worklist Wave harian Rekapan Nota (Fiori S2): kartu ringkas pool/exception/outlet tanpa area, daftar wave,
 *   dialog Unggah file export dan Wave baru (pengganti panel atas + prompt browser).
 * Caller: app/(dashboard)/rekapan-nota/page.tsx.
 * Dependensi: GET /api/rekapan-nota/wave, GET /api/rekapan-nota/pool, POST /api/rekapan-nota/upload, POST /api/rekapan-nota/wave;
 *   components/fiori/{core,interactive}, ./kirim (kirimJson), lib/rekapan-nota/ui, lib/beranda (witaToday), lib/tampil (KOSONG, sebabHttp).
 * Main Functions: RekapanNota.
 * Side Effects: HTTP baca/tulis di atas. Tidak ada localStorage. Hasil unggah melaporkan nota baru/sudah ada/berubah (BL-54);
 *   logic BL-55 belum ditulis (varian berlabel).
 */
"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { ChevronRight, MapPin, Plus, Truck, Upload } from "lucide-react";
import {
    Button, EmptyState, ErrorState, ListItem, MessageStrip, ResponsiveTable, Skeleton, StatusBadge, VariantNote, type Column,
} from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { witaToday } from "@/lib/beranda";
import { WAVE_STATUS, ambil, tanggalPanjang, tanggalPendek, urutanBerikutnya, type WaveStatusKode } from "@/lib/rekapan-nota/ui";
import { KOSONG, sebabHttp } from "@/lib/tampil";
import { kirimJson } from "./kirim";

type Wave = { id: number; tanggal: string; urutan: number; nama: string; tipe: string; status: WaveStatusKode; jumlah_nota: number; exception_open: number };
type PoolRingkas = { jumlahNota: number; tanpaArea: number; disembunyikan: number; kanvasNihilOleh: string | null };
type UploadResult = {
    tanggal: string; jumlahNota: number; jumlahBaris: number; principal: string[]; fileSama?: boolean;
    notaBaru?: number; notaSudahAda?: number; notaLebihBaru?: number; notaDiganti?: number; notaSelisih?: Array<{ noNota: string; waveId: number; wave: string }>;
};

const TIPE_LABEL: Record<string, string> = { reguler: "Reguler", kanvas: "Kanvas" };
/** Angka kartu ringkasan: ukuran judul kecil, bukan angka KPI besar (kartu tidak menumpuk di ponsel). */
const ANGKA_KARTU = { font: "var(--fs-title-2)" } as const;
const fmtMB = (bytes: number) => `${(bytes / 1_048_576).toLocaleString("id-ID", { maximumFractionDigits: 1 })} MB`;

export default function RekapanNota({ permKeys }: { permKeys: string[] }) {
    const keys = useMemo(() => new Set(permKeys), [permKeys]);
    const bolehKelola = keys.has("rekapan_nota.manage");
    const [tanggal, setTanggal] = useState(witaToday);
    const [wave, muatWave] = useLoad(useCallback(() => ambil<Wave[]>(`/api/rekapan-nota/wave?tanggal=${tanggal}`, (j) => (j as { wave: Wave[] }).wave), [tanggal]));
    const [pool, muatPool] = useLoad(useCallback(() => ambil<PoolRingkas>(`/api/rekapan-nota/pool?tanggal=${tanggal}&tipe=reguler`), [tanggal]));
    const muat = () => { muatWave(); muatPool(); };
    const [dialog, setDialog] = useState<"unggah" | "waveBaru" | null>(null);
    // Draf unggah: berkas dipilih tapi belum/gagal diunggah tetap tersimpan supaya bisa dilanjutkan.
    const [berkas, setBerkas] = useState<File | null>(null);
    const [tanggalBerkas, setTanggalBerkas] = useState(tanggal);
    const [galatUnggah, setGalatUnggah] = useState<{ pesan: string; tanggalTersedia?: string[] } | null>(null);
    const [hasilUnggah, setHasilUnggah] = useState<UploadResult | null>(null);
    const [tipeBaru, setTipeBaru] = useState<"reguler" | "kanvas">("reguler");
    const [namaBaru, setNamaBaru] = useState("");


    async function unggah() {
        if (!berkas) return;
        setGalatUnggah(null); setHasilUnggah(null);
        const form = new FormData();
        form.append("file", berkas);
        form.append("tanggal", tanggalBerkas);
        const { ok, pasti, status, payload } = await kirimJson<UploadResult & { tanggalTersedia: string[] }>("/api/rekapan-nota/upload", "POST", form);
        setDialog(null);
        if (!ok) {
            // Galat tampil di halaman (daftar wave tetap terlihat); berkas tetap tersimpan sebagai draf.
            setGalatUnggah({ pesan: payload.error ?? sebabHttp(status), tanggalTersedia: payload.tanggalTersedia });
            if (!pasti) muat();
            return;
        }
        setHasilUnggah(payload as UploadResult);
        setBerkas(null);
        if (payload.tanggal && payload.tanggal !== tanggal) setTanggal(payload.tanggal); else muat();
    }

    async function buatWave() {
        const urutan = urutanBerikutnya(wave.data ?? [], tipeBaru);
        const r = await kirimJson("/api/rekapan-nota/wave", "POST", { tanggal, urutan, nama: namaBaru.trim(), tipe: tipeBaru });
        if (!r.ok) { if (!r.pasti) muat(); throw new Error(r.payload.error ?? "Gagal membuat wave."); }
        setDialog(null); setNamaBaru("");
        muat();
    }

    const daftar = wave.data ?? [];
    const exceptionTerbuka = daftar.reduce((a, w) => a + w.exception_open, 0);
    const waveException = daftar.find((w) => w.exception_open > 0);
    const kosongTotal = wave.status === "siap" && pool.status === "siap" && daftar.length === 0 && (pool.data?.jumlahNota ?? 0) === 0 && (pool.data?.disembunyikan ?? 0) === 0;
    const urutanBaru = urutanBerikutnya(daftar, tipeBaru);
    const setelah = daftar.filter((w) => w.tipe === tipeBaru).at(-1);

    const kolom: Column<Wave>[] = [
        { key: "urutan", header: "#", align: "end", cell: (w) => <span className="fi-tnum">{w.urutan}</span> },
        { key: "nama", header: "Wave", cell: (w) => <><b>{w.nama}</b><span className="fi-sub">{TIPE_LABEL[w.tipe] ?? w.tipe} · Wave #{w.id}</span></> },
        { key: "status", header: "Status", cell: (w) => <StatusBadge tone={WAVE_STATUS[w.status]?.tone ?? "neu"}>{WAVE_STATUS[w.status]?.label ?? w.status}</StatusBadge> },
        { key: "nota", header: "Nota", align: "end", cell: (w) => <span className="fi-tnum">{w.jumlah_nota}</span> },
        { key: "exception", header: "Masalah", cell: (w) => w.exception_open ? <span className="fi-why">{w.exception_open} terbuka</span> : <span className="fi-small fi-subtle">{KOSONG}</span> },
        { key: "buka", header: "", cell: (w) => <Link className="fi-btn fi-btn--tertiary" href={`/rekapan-nota/wave/${w.id}`}>Buka<ChevronRight className="fi-icon" aria-hidden /></Link> },
    ];

    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Gudang</span></li><li><span aria-current="page">Rekapan Nota</span></li></ol></nav>
                <h1>Rekapan Nota · {tanggalPanjang(tanggal)}</h1>
                <p>Susun nota hari ini ke wave picking, lalu cetak lembar rekapan dan TTF. Satu nota hanya bisa berada di satu wave.</p>
                <div className="fi-page-bar">
                    <FormField label="Tanggal">{(a11y) => <input {...a11y} className="fi-input" type="date" value={tanggal} onChange={(e) => { if (e.target.value) setTanggal(e.target.value); }} />}</FormField>
                    <span className="fi-spacer" />
                    <Link href="/rekapan-nota/kanvas" className="fi-btn fi-btn--secondary"><Truck className="fi-icon" aria-hidden />Nota kanvas</Link>
                    <Link href="/rekapan-nota/area" className="fi-btn fi-btn--secondary"><MapPin className="fi-icon" aria-hidden />Mapping area</Link>
                    {bolehKelola && <Button icon={<Upload className="fi-icon" aria-hidden />} onClick={() => { setTanggalBerkas(tanggal); setDialog("unggah"); }}>Unggah file export…</Button>}
                    {bolehKelola && <Button variant="primary" icon={<Plus className="fi-icon" aria-hidden />} onClick={() => setDialog("waveBaru")}>Wave baru…</Button>}
                </div>
            </header>

            {galatUnggah && (
                <MessageStrip tone="neg" title={galatUnggah.pesan} onClose={() => setGalatUnggah(null)}>
                    {galatUnggah.tanggalTersedia?.length ? <>Tanggal di file: {galatUnggah.tanggalTersedia.map(tanggalPendek).join(", ")}. Pilih tanggal yang sesuai di dialog Unggah, atau ekspor ulang dari Accurate.</> : null}
                </MessageStrip>
            )}
            {hasilUnggah && (
                <>
                    <MessageStrip tone="pos" title={`${hasilUnggah.notaBaru ?? hasilUnggah.jumlahNota} nota baru masuk daftar tunggu ${tanggalPendek(hasilUnggah.tanggal)}.`} onClose={() => setHasilUnggah(null)}>
                        {hasilUnggah.fileSama && <>File ini sudah pernah diunggah; notanya diperiksa lagi satu per satu. </>}
                        {hasilUnggah.jumlahNota} nota di file · {hasilUnggah.notaSudahAda ?? 0} sudah ada di daftar tunggu, dilewati · {hasilUnggah.notaDiganti ?? 0} berubah sebelum masuk wave, diganti isi terbaru
                        {hasilUnggah.notaLebihBaru ? <> · {hasilUnggah.notaLebihBaru} sudah terisi dari file yang lebih baru, tidak ditimpa</> : null}.
                        {" "}Principal: {hasilUnggah.principal.join(", ") || KOSONG}.
                    </MessageStrip>
                    {Boolean(hasilUnggah.notaSelisih?.length) && (
                        <MessageStrip tone="warn" title={`${hasilUnggah.notaSelisih!.length} nota berubah setelah masuk wave.`}>
                            Wave tetap memakai isi lama; selisihnya dicatat sebagai masalah “Selisih dengan file”:{" "}
                            {[...new Map(hasilUnggah.notaSelisih!.map((s) => [s.waveId, s])).values()].map((s, i) => (
                                <span key={s.waveId}>{i ? ", " : ""}<Link href={`/rekapan-nota/wave/${s.waveId}`}>Wave {s.wave}</Link></span>
                            ))}
                            {" "}({hasilUnggah.notaSelisih!.map((s) => s.noNota).join(", ")}).
                        </MessageStrip>
                    )}
                </>
            )}
            {berkas && !hasilUnggah && (
                <MessageStrip tone="info" title={`${berkas.name} dipilih untuk ${tanggalPendek(tanggalBerkas)}, belum diunggah.`}>
                    <Button variant="tertiary" onClick={() => setDialog("unggah")}>Lanjutkan unggah…</Button>
                </MessageStrip>
            )}

            {wave.status === "memuat" && !wave.data ? (
                <>
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="fi-kc"><Skeleton rows={2} label="Memuat ringkasan" /></div>)}</div>
                    <div className="fi-panel"><Skeleton rows={4} label="Memuat daftar wave" /></div>
                </>
            ) : wave.status === "galat" && !wave.data ? (
                <div className="fi-panel"><ErrorState message={`Daftar wave tidak bisa dimuat (${wave.error}).`} onRetry={muat} /></div>
            ) : kosongTotal ? (
                <>
                    <div className="fi-panel">
                        <EmptyState title={`Belum ada nota ${tanggalPendek(tanggal)} di daftar tunggu`}
                            message="Unggah file export Rincian Faktur Penjualan. Satu file bisa berisi beberapa hari; hanya baris tanggal ini yang masuk daftar tunggu."
                            action={bolehKelola ? <Button variant="primary" icon={<Upload className="fi-icon" aria-hidden />} onClick={() => { setTanggalBerkas(tanggal); setDialog("unggah"); }}>Unggah file export…</Button> : undefined} />
                    </div>
                    <VariantNote bl="BL-55">Tanggal di layar ini mengikuti jam Makassar. Bila tanggalnya kosong, server masih memakai jam UTC.</VariantNote>
                </>
            ) : (
                <>
                    {/* Dua kolom di ponsel dengan angka sedang: empat kartu satu kolom menumpuk jauh sebelum daftar wave. */}
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy={wave.status === "memuat" || pool.status === "memuat" || undefined}>
                        <div className="fi-kc"><span>Daftar tunggu reguler</span><b style={ANGKA_KARTU}>{pool.status === "galat" ? KOSONG : pool.data?.jumlahNota ?? "…"}</b><small>{pool.status === "galat" ? "tidak bisa dimuat" : "nota belum masuk wave"}</small></div>
                        <Link href="/rekapan-nota/kanvas" className="fi-kc"><span>Daftar tunggu kanvas</span><b style={ANGKA_KARTU}>{pool.status === "galat" ? KOSONG : pool.data?.disembunyikan ?? "…"}</b><small>{pool.data?.kanvasNihilOleh ? `dinyatakan tidak ada oleh ${pool.data.kanvasNihilOleh}` : "dicetak setelah kanvaser pulang"}</small></Link>
                        {waveException
                            ? <Link href={`/rekapan-nota/wave/${waveException.id}`} className="fi-kc" data-tone="neg"><span>Masalah terbuka</span><b style={ANGKA_KARTU}>{exceptionTerbuka}</b><small>di Wave {waveException.nama}{daftar.filter((w) => w.exception_open > 0).length > 1 ? " dan lainnya" : ""}</small></Link>
                            : <div className="fi-kc"><span>Masalah terbuka</span><b style={ANGKA_KARTU}>{exceptionTerbuka}</b><small>tidak ada yang menahan konfirmasi</small></div>}
                        <Link href="/rekapan-nota/area" className="fi-kc" data-tone={pool.data?.tanpaArea ? "warn" : undefined}><span>Outlet tanpa area</span><b style={ANGKA_KARTU}>{pool.status === "galat" ? KOSONG : pool.data?.tanpaArea ?? "…"}</b><small>nota Heinz di daftar tunggu tanggal ini, areanya belum diisi</small></Link>
                    </div>
                    <ResponsiveTable<Wave>
                        title="Wave" count={daftar.length} columns={kolom} rows={daftar} rowKey={(w) => String(w.id)}
                        status={wave.status} error={wave.error} onRetry={muat}
                        empty={{ title: "Belum ada wave untuk tanggal ini", message: "Daftar tunggu sudah berisi nota. Buat wave, lalu pilih notanya.", action: bolehKelola ? <Button variant="primary" icon={<Plus className="fi-icon" aria-hidden />} onClick={() => setDialog("waveBaru")}>Wave baru…</Button> : undefined }}
                        mobileItem={(w) => (
                            <ListItem href={`/rekapan-nota/wave/${w.id}`} doc={`#${w.id}`} title={`${w.urutan}. Wave ${w.nama} · ${TIPE_LABEL[w.tipe] ?? w.tipe} · ${w.jumlah_nota} nota`}
                                meta={w.exception_open ? <span className="fi-why">{w.exception_open} masalah terbuka</span> : undefined}
                                badge={<StatusBadge tone={WAVE_STATUS[w.status]?.tone ?? "neu"}>{WAVE_STATUS[w.status]?.label ?? w.status}</StatusBadge>} />
                        )} />
                </>
            )}

            <ConfirmDialog open={dialog === "waveBaru"} onClose={() => setDialog(null)} title={`Wave baru ${tanggalPendek(tanggal)}`} tag="Buat" confirmLabel="Buat wave"
                confirmDisabled={namaBaru.trim() ? undefined : "Isi nama wave dulu"} onConfirm={buatWave}
                facts={[["Urutan", setelah ? `${urutanBaru}, setelah ${setelah.nama}` : String(urutanBaru)], ["Isi", tipeBaru === "kanvas" ? "Hanya nota bertanda kanvas" : "Nota reguler dari daftar tunggu; nota bertanda kanvas hanya masuk wave kanvas"]]}>
                <div className="fi-segs" role="group" aria-label="Tipe wave">
                    {(["reguler", "kanvas"] as const).map((t) => <button key={t} type="button" aria-pressed={tipeBaru === t} onClick={() => setTipeBaru(t)}>{TIPE_LABEL[t]}</button>)}
                </div>
                <FormField label="Nama" required help="Misalnya Pagi, Siang, Sore.">{(a11y) => <input {...a11y} className="fi-input" value={namaBaru} onChange={(e) => setNamaBaru(e.target.value)} autoFocus />}</FormField>
            </ConfirmDialog>

            <ConfirmDialog open={dialog === "unggah"} onClose={() => setDialog(null)} title="Unggah file export ke daftar tunggu" tag="Unggah" confirmLabel="Unggah file"
                confirmDisabled={berkas ? undefined : "Pilih file dulu"} onConfirm={unggah}
                facts={[["Yang masuk", "Hanya baris Penjualan Bruto bertanggal ini; retur dibuang"], ["File yang sama", "Boleh diunggah lagi; notanya tidak menjadi dobel"],
                    ["Nota yang sudah ada", "Tidak ditulis ulang; yang berubah setelah masuk wave dicatat sebagai masalah"]]}>
                <FormField label="Tanggal data" required help="Satu file bisa berisi beberapa hari; hanya baris tanggal ini yang masuk daftar tunggu.">
                    {(a11y) => <input {...a11y} className="fi-input" type="date" value={tanggalBerkas} onChange={(e) => { if (e.target.value) setTanggalBerkas(e.target.value); }} />}
                </FormField>
                <FormField label="File export (.xlsx)" required>
                    {(a11y) => <input {...a11y} className="fi-input" type="file" accept=".xlsx" onChange={(e) => setBerkas(e.target.files?.[0] ?? null)} />}
                </FormField>
                {berkas && <div className="fi-dropzone"><b>{berkas.name}</b><span>Export Rincian Faktur Penjualan dari Accurate · {fmtMB(berkas.size)}</span></div>}
            </ConfirmDialog>
        </div>
    );
}
