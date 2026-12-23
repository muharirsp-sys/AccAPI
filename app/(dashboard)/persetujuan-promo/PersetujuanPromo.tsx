/*
 * Tujuan: Pemeriksaan promo oleh SM lalu Accounting (owner Q795A-C, Q213, Q1093): yang diperiksa adalah salinan beku yang nanti dimuat ke gerbang
 *   faktur, lengkap dengan uji otomatis, tabrakan dengan surat lain, beda dengan aturan sekarang, dan faktur yang sudah terbit di periodenya.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/promo-rule/pengajuan, GET /api/promo-rule/approval (bukti PDF), ../summary/HasilSimulasi, components/fiori.
 * Main Functions: PersetujuanPromo (default), Rincian, DialogAksi. Side Effects: HTTP. Tombol mengikuti `aksi` dari server; server memeriksa ulang.
 */
"use client";

import { useCallback, useState, type ReactNode } from "react";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, KeyValues, ListItem, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import type { daftarPengajuan, rincianPengajuan } from "@/lib/promo-persetujuan-db";
import { CATATAN_MIN, TAMPIL_PENGAJUAN, type AksiPengajuan, type StatusPengajuan } from "@/lib/promo-persetujuan";
import { manfaat, rupiah, STATUS_ATURAN, statusAturan, tgl } from "@/lib/promo-ui";
import { hariIniWita, sebabHttp, waktuWita } from "@/lib/tampil";
import HasilSimulasi from "../summary/HasilSimulasi";

type Baris = Omit<Awaited<ReturnType<typeof daftarPengajuan>>[number], "diajukanPada" | "smPada" | "accountingPada"> & { diajukanPada: string };
type Rinci = Exclude<Awaited<ReturnType<typeof rincianPengajuan>>, { galat: unknown }>;
const URL_API = "/api/promo-rule/pengajuan";
const SARING = { tunggu: "Menunggu saya", proses: "Masih diperiksa", berlaku: "Sudah disetujui", semua: "Semua" } as const;
type Saring = keyof typeof SARING;
const cocok = (p: Baris, s: Saring) => s === "semua" || (s === "tunggu" ? p.giliranSaya : s === "proses" ? ["menunggu_sm", "menunggu_accounting", "dikembalikan"].includes(p.status) : ["disetujui", "dihentikan"].includes(p.status));
const AKSI: Record<AksiPengajuan, { tombol: string; label: string; tone?: "neg" }> = {
    setujui: { tombol: "Setujui…", label: "Setujui" }, kembalikan: { tombol: "Kembalikan…", label: "Kembalikan" },
    hentikan: { tombol: "Hentikan program…", label: "Hentikan", tone: "neg" }, lanjutkan: { tombol: "Lanjutkan program…", label: "Lanjutkan" },
};
const JEJAK: Record<Rinci["riwayat"][number]["aksi"], string> = { ajukan: "Diajukan", setujui: "Disetujui", kembalikan: "Dikembalikan", hentikan: "Dihentikan", lanjutkan: "Dilanjutkan", ganti: "Diganti" };
const PERIKSA: Partial<Record<StatusPengajuan, string>> = {
    menunggu_sm: "SM memeriksa tujuan program, barang, toko peserta, dan target.",
    menunggu_accounting: "Accounting memeriksa hitungan potongan, siapa yang menanggung, dan hak klaimnya. Begitu disetujui, aturannya langsung dipakai order dan gerbang faktur sesuai periodenya.",
};
const manfaatDari = (x: string) => { const i = x.indexOf(":"); return i < 0 ? x : manfaat(x.slice(0, i), x.slice(i + 1)); };
const UL = { listStyle: "none", padding: 0, margin: 0 } as const, TITIK = { margin: "4px 0 0", paddingLeft: "1rem" } as const;

function Badge({ p }: { p: Pick<Baris, "status" | "mulai" | "akhir"> }) {
    // Disetujui belum tentu sedang berlaku: gerbang tetap menunggu tanggal mulainya.
    const x = p.status === "disetujui" ? { ...STATUS_ATURAN[statusAturan({ active: true, periodStart: p.mulai, periodEnd: p.akhir }, hariIniWita())] } : TAMPIL_PENGAJUAN[p.status];
    return <StatusBadge tone={x.tone}>{x.label}</StatusBadge>;
}

export default function PersetujuanPromo({ idAwal }: { idAwal: number | null }) {
    const [load, ulang] = useLoad(useCallback(() => baca(URL_API, (j) => j.rows as unknown as Baris[], "Daftar pengajuan gagal dimuat."), []));
    const [pilih, setPilih] = useState(idAwal), [saring, setSaring] = useState<Saring | null>(idAwal ? "semua" : null), [kabar, setKabar] = useState("");
    const d = load.data;
    // Tanpa giliran, pembaca tetap melihat yang sedang berjalan.
    const pakai: Saring = saring ?? (d?.some((p) => p.giliranSaya) ? "tunggu" : "proses");
    const rows = d?.filter((p) => cocok(p, pakai)) ?? [], p = d?.find((x) => x.id === pilih) ?? null;
    const buka = (id: number | null) => { setPilih(id); window.history.replaceState(null, "", id ? `/persetujuan-promo?id=${id}` : "/persetujuan-promo"); };

    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Jejak halaman"><ol className="fi-crumb"><li><span>Promo &amp; Klaim</span></li><li><span aria-current="page">Persetujuan Promo</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Persetujuan Promo</h1></div>
            <p>Admin Promo mengajukan dari Summary, SM memeriksa, lalu Accounting menyetujui. Aturan dari Summary baru dipakai order dan gerbang faktur sesudah langkah terakhir. Aturan yang diketik di Aturan Promo tidak lewat sini.</p>
            <FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={pakai} onChange={(e) => setSaring(e.target.value as Saring)}>{Object.entries(SARING).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
        </header>
    );
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Daftar pengajuan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat pengajuan promo" />}</div>;
    const daftar = (
        <Section title="Daftar pengajuan" subtitle={`${rows.length} pengajuan`}>
            {rows.length === 0 ? <EmptyState title={pakai === "tunggu" ? "Tidak ada yang menunggu Anda" : "Belum ada pengajuan"} message={pakai === "semua" ? "Pengajuan dibuat dari Summary Promo sesudah surat terbit." : undefined} /> : (
                <ul aria-label="Daftar pengajuan" style={UL}>{rows.map((x) => (
                    <li key={x.id}><ListItem current={x.id === pilih} onClick={() => buka(x.id)} doc={x.surat.join(", ")} title={x.namaProgram || x.principal} badge={<Badge p={x} />}
                        meta={`${x.principal} · versi ${x.versi} · ${tgl(x.mulai)} sampai ${tgl(x.akhir)} · ${x.diajukanNama}`} /></li>))}</ul>
            )}
        </Section>
    );
    return (
        <div className="fi-page">
            {kepala}
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <FlexibleColumnLayout list={daftar} detail={p ? <Rincian key={`${p.id}-${p.status}`} p={p} onSelesai={(teks) => { setKabar(teks); ulang(); }} />
                : <EmptyState title={pilih ? "Pengajuan itu tidak ada di daftar" : "Pilih pengajuan di daftar"} message="Uji otomatis, aturan, dan riwayat persetujuannya tampil di sini." />}
                detailOpen={p !== null} onBack={() => buka(null)} listLabel="Daftar pengajuan" detailLabel="Rincian pengajuan" />
        </div>
    );
}

function Rincian({ p, onSelesai }: { p: Baris; onSelesai: (teks: string) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_API}?id=${p.id}`, (j) => j as unknown as Rinci, "Rincian pengajuan gagal dimuat."), [p.id]));
    const [aksi, setAksi] = useState<AksiPengajuan | null>(null), r = load.data;
    const uji = r ? [...r.ujiPeriode.map((u) => ({ k: `${u.surat}: ${tgl(u.mulai)} sampai ${tgl(u.akhir)}`, ok: !u.galat, v: u.galat ?? `${u.kasus.length} tanggal uji sesuai: ${u.kasus.map((x) => `${x.tanggal ? tgl(x.tanggal) : "tanpa tanggal"} ${x.jadi ? "berlaku" : "tidak"}`).join(", ")}` })),
        ...r.ujiAmbang.map((u) => ({ k: `${u.kelompok}: ambang ${u.ambang}`, ok: !u.galat, v: u.galat ?? "Di bawah ambang tidak berhak, tepat di ambang berhak" }))] : [];
    return (
        <div className="grid gap-3 pb-4">
            <header className="fi-oph">
                <div className="fi-oph-title"><h2 style={{ font: "var(--fs-title-1)", overflowWrap: "anywhere" }}>{p.surat.join(", ")}</h2><Badge p={p} /></div>
                <dl className="fi-attrs">
                    <div><dt>Program</dt><dd>{p.namaProgram || p.principal}</dd></div>
                    <div><dt>Principal</dt><dd>{p.principal}</dd></div>
                    <div><dt>Periode</dt><dd>{tgl(p.mulai)} sampai {tgl(p.akhir)}</dd></div>
                    <div><dt>Versi</dt><dd>{p.versi}, {p.jumlahAturan} aturan</dd></div>
                    <div><dt>Pengaju</dt><dd>{p.diajukanNama}, {waktuWita(p.diajukanPada)}</dd></div>
                </dl>
            </header>
            {!r ? <div className="px-3">{load.status === "galat" ? <ErrorState title="Rincian belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat rincian pengajuan" />}</div> : (
                <div className="grid gap-3 px-3">
                    {!r.bukti.sama && <MessageStrip tone="neg" title="Bukti atau pernyataan berubah sejak diajukan.">Kembalikan supaya diajukan ulang.</MessageStrip>}
                    {(r.pesertaBerubah.tambah > 0 || r.pesertaBerubah.kurang > 0) && <MessageStrip tone="warn" title="Daftar toko peserta berubah sejak diajukan:">{r.pesertaBerubah.tambah} toko ditambah, {r.pesertaBerubah.kurang} dikurangi atau diubah masanya. Perubahan itu belum ikut; ajukan ulang supaya berlaku.</MessageStrip>}
                    <Section id="putusan" title="Keputusan" subtitle={TAMPIL_PENGAJUAN[r.status].label}>
                        <div className="fi-sect-in grid gap-2">
                            {PERIKSA[r.status] && <p style={{ margin: 0 }}>{PERIKSA[r.status]}</p>}
                            {r.aksi.length > 0 ? <div className="fi-btnrow">{r.aksi.map((a) => <Button key={a} variant={a === "setujui" ? "primary" : "secondary"} onClick={() => setAksi(a)}>{AKSI[a].tombol}</Button>)}</div>
                                : <p className="fi-small fi-muted" style={{ margin: 0 }}>{["menunggu_sm", "menunggu_accounting"].includes(r.status) ? "Menunggu pemeriksa lain. Pengaju tidak bisa menyetujui pengajuannya sendiri, dan SM serta Accounting harus dua orang." : "Tidak ada tindakan untuk akun Anda."}</p>}
                        </div>
                    </Section>
                    {r.konflik.length > 0 && (
                        <Section id="tabrakan" title="Bertabrakan dengan surat lain" subtitle="Barang, masa, dan toko yang sama punya potongan berbeda">
                            <div className="fi-sect-in"><ul aria-label="Tabrakan" style={TITIK}>{r.konflik.map((k) => (
                                <li key={`${k.suratLain}|${k.dari}|${k.baru}|${k.lain}`}><b>{k.suratLain}</b> memberi {manfaatDari(k.lain)}, surat ini {manfaatDari(k.baru)}, pada {tgl(k.dari)} sampai {tgl(k.sampai)}.
                                    <span className="fi-codes">{k.barang.length} barang: {k.barang.slice(0, 8).join(", ")}{k.barang.length > 8 ? ", …" : ""}</span></li>))}</ul></div>
                        </Section>)}
                    <Section id="uji" title="Uji otomatis" subtitle={uji.every((u) => u.ok) ? `${uji.length} kelompok lulus` : "Ada yang gagal"}>
                        <div className="fi-sect-in"><KeyValues align="start" items={uji.map((u) => [u.k, <span key={u.k} className={u.ok ? "fi-small" : "fi-small fi-why"}>{u.v}</span>])} /></div>
                    </Section>
                    {r.perubahan && (
                        <Section id="perubahan" title="Dibanding aturan sekarang" subtitle="Seluruh aturan surat ini yang sedang dipakai, termasuk yang diketik atau dari Excel, diganti isi pengajuan">
                            <div className="fi-sect-in grid gap-2">
                                <KeyValues items={[["Aturan baru", String(r.perubahan.baru)], ["Tidak ada lagi", String(r.perubahan.hilang)], ["Tetap", String(r.perubahan.sama)], ["Isinya berubah", String(r.perubahan.berubah.length)]]} />
                                {r.perubahan.berubah.length > 0 && <ul aria-label="Isi yang berubah" className="fi-small" style={TITIK}>{r.perubahan.berubah.slice(0, 30).map((x, i) => <li key={i}>{x.kode} {x.nama}: {x.apa} {manfaatDari(x.dari)} menjadi {manfaatDari(x.jadi)}</li>)}</ul>}
                                {r.perubahan.berubah.length > 30 && <p className="fi-small fi-muted" style={{ margin: 0 }}>30 dari {r.perubahan.berubah.length} perubahan ditampilkan.</p>}
                            </div>
                        </Section>)}
                    {r.dampak && r.dampak.baris > 0 && (
                        <Section id="dampak" title="Faktur yang sudah terbit di periode ini" subtitle={`Sejak ${tgl(r.dampak.mulai)}; tidak ada faktur yang diubah`}>
                            <div className="fi-sect-in"><KeyValues items={[["Baris faktur", r.dampak.baris.toLocaleString("id-ID")], ["Toko", String(r.dampak.toko)], ["Barang", String(r.dampak.barang)], ["Nilai sebelum PPN", rupiah(Math.round(r.dampak.nilai))]]} /></div>
                        </Section>)}
                    <Section id="aturan" title="Aturan yang diajukan" subtitle={`${r.jumlahAturan} aturan`}>
                        <div className="fi-sect-in grid gap-3"><HasilSimulasi s={r.simulasi} />
                            <KeyValues items={[["Bukti tanda tangan (PDF)", r.bukti.nama ? <a key="b" href={`/api/promo-rule/approval?draftId=${encodeURIComponent(r.draftId)}&file=1`}>{r.bukti.nama}</a> : "belum ada"], ["Dinyatakan benar oleh", r.bukti.dinyatakan],
                                ...r.peserta.map((x) => [`Daftar outlet ${x.nama}`, x.toko ? `${x.toko} toko` : "belum ada isinya"] as [string, ReactNode])]} /></div>
                    </Section>
                    <Section id="riwayat" title="Riwayat">
                        <div className="fi-sect-in"><ul className="fi-berkas" aria-label="Riwayat pengajuan">{r.riwayat.map((x, i) => (
                            <li key={i} className="fi-small"><b>{JEJAK[x.aksi]}</b> · {x.nama}, {waktuWita(x.pada)}{x.catatan ? ` · ${x.catatan}` : ""}</li>))}</ul></div>
                    </Section>
                </div>)}
            {r && aksi && <DialogAksi r={r} aksi={aksi} onTutup={() => setAksi(null)} onSelesai={onSelesai} />}
        </div>
    );
}

function DialogAksi({ r, aksi, onTutup, onSelesai }: { r: Rinci; aksi: AksiPengajuan; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [catatan, setCatatan] = useState("");
    const jalan = aksi === "hentikan" || aksi === "lanjutkan", surat = (jalan ? r.suratMilik : r.surat).join(", "), akhir = r.status === "menunggu_accounting", wajib = aksi !== "setujui" || r.konflik.length > 0;
    const akibat: Record<AksiPengajuan, string> = {
        setujui: akhir ? `${r.jumlahAturan} aturan langsung masuk gerbang faktur dan berlaku dalam periodenya` : "Diteruskan ke Accounting; belum berlaku",
        kembalikan: "Kembali ke Admin Promo; aturan sekarang tidak berubah",
        hentikan: "Semua potongan surat ini berhenti mulai hari ini, termasuk sisa versi lamanya. Faktur yang sudah terbit sampai kemarin tetap dibenarkan",
        lanjutkan: "Isi versi ini berlaku lagi mulai hari ini, atau mulai tanggalnya bila belum tiba. Hari-hari saat dihentikan dan sisa versi lama tetap tanpa potongan",
    };
    async function kirim() {
        const res = await fetch(URL_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: r.id, aksi, catatan: catatan.trim() }) }).catch(() => { throw new Error(sebabHttp(0)); });
        const j = await res.json().catch(() => ({})) as { error?: string; rincian?: string[]; status?: StatusPengajuan; aturan?: number };
        if (!res.ok) throw new Error([j.error ?? sebabHttp(res.status), ...(j.rincian ?? []).slice(0, 5)].join(" "));
        onTutup();
        onSelesai(aksi === "setujui" ? j.status === "disetujui" ? `${surat} disetujui. ${j.aturan} aturan masuk gerbang faktur.` : `${surat} diteruskan ke Accounting.` : aksi === "kembalikan" ? `${surat} dikembalikan ke Admin Promo.` : aksi === "hentikan" ? `${surat} dihentikan.` : `${surat} berlaku lagi.`);
    }
    return (
        <ConfirmDialog open onClose={onTutup} tag={akhir && aksi === "setujui" ? "Langkah terakhir" : undefined} title={`${AKSI[aksi].label} ${surat}?`} confirmLabel={AKSI[aksi].label} onConfirm={kirim}
            confirmDisabled={wajib && catatan.trim().length < CATATAN_MIN ? `Tulis alasannya, minimal ${CATATAN_MIN} huruf` : undefined}
            facts={[["Program", `${r.namaProgram || r.principal}, versi ${r.versi}`], ["Akibat", akibat[aksi]], ...(jalan && r.suratMilik.length < r.surat.length ? [["Tidak ikut", `${r.surat.filter((x) => !r.suratMilik.includes(x)).join(", ")}: sudah memakai versi lain`] as [string, string]] : []), ...(aksi === "setujui" && r.konflik.length ? [["Tabrakan", `${new Set(r.konflik.map((k) => k.suratLain)).size} surat lain; tulis dasar keputusannya`] as [string, ReactNode]] : [])]}>
            <FormField label={wajib ? "Alasan" : "Catatan"} required={wajib}>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={1000} value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}
