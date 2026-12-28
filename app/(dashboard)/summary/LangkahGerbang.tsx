/*
 * Tujuan: Langkah berikutnya setelah Summary terbit (Fiori S4a): daftar SEMUA publikasi Summary, simulasi atas faktur nyata (tidak menulis),
 *   bukti tanda tangan, pernyataan program benar (dialog), dan Ajukan ke SM (dialog; owner Q795A-C). Aturan masuk gerbang faktur sesudah
 *   Accounting menyetujui di /persetujuan-promo.
 * Caller: app/(dashboard)/summary/Summary.tsx.
 * Dependensi: GET|POST /api/promo-rule/from-summary, GET|POST /api/promo-rule/approval; components/fiori/*; lib/promo-ui, lib/promo-persetujuan.
 * Main Functions: LangkahGerbang, Terbit (tipe).
 * Side Effects: HTTP; Ajukan menulis `promo_pengajuan`; persetujuan menulis promo_letter_approval. Simulasi tidak menulis apa pun.
 *   Galat Ajukan dan pernyataan tampil di dialog (dialog tetap terbuka); hasil sukses digulirkan ke strip supaya terlihat.
 *
 * Hanya publikasi yang muncul: menerbitkan adalah satu-satunya tempat seseorang menyatakan sudah memeriksa surat, dan gerbang yang menahan
 * faktur tidak boleh menerima yang belum diperiksa. Program yang tidak bisa dinyatakan utuh ditolak beserta sebabnya, bukan dimuat separuh.
 */

import { useEffect, useRef, useState } from "react";
import { FlaskConical, ShieldCheck, Upload } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge, VariantNote, type Column } from "@/components/fiori/core";
import { ConfirmDialog, FormField, type Load } from "@/components/fiori/interactive";
import { KOSONG, sebabHttp, waktuWita } from "@/lib/tampil";
import { tgl } from "@/lib/promo-ui";
import { TAMPIL_PENGAJUAN, type StatusPengajuan } from "@/lib/promo-persetujuan";
import type { Simulation } from "@/lib/summary-simulation";
import HasilSimulasi from "./HasilSimulasi";

export type Terbit = {
    draft_id: string; title: string; published_at: string; surat_program: string; principal: string; nama_program: string; kelompok: string;
    period: { start?: string; end?: string }; programs: number; codes: string[]; sudahDimuat: boolean;
    /** Pengajuan persetujuan terakhir publikasi ini. */
    pengajuan?: { id: number; versi: number; status: StatusPengajuan } | null;
};
type Persetujuan = { dicentang: boolean; dicentangOleh: string; dicentangPada: string | null; catatan: string; buktiNama: string; buktiUkuran: number; buktiOleh: string; buktiPada: string | null };
type Laporan = { tone: "pos" | "warn" | "neg"; judul: string; rincian: string[] };

/** Jaringan putus menjadi kalimat sebab, bukan "Failed to fetch". */
const minta = (url: string, init?: RequestInit) => fetch(url, init).catch(() => { throw new Error(sebabHttp(0)); });

export default function LangkahGerbang({ publikasi, muatUlang, draftAktif, bolehUbah }: { publikasi: Load<Terbit[]>; muatUlang: () => void; draftAktif?: string; bolehUbah: boolean }) {
    const [buka, setBuka] = useState<{ entry: Terbit; sim: Simulation; setuju: Persetujuan } | null>(null);
    const [catatan, setCatatan] = useState("");
    const [pesan, setPesan] = useState("");
    const [sibuk, setSibuk] = useState<string | null>(null);
    const [dialog, setDialog] = useState<"nyatakan" | "ajukan" | null>(null);
    const [laporan, setLaporan] = useState<Laporan | null>(null);
    const daftar = publikasi.data ?? [];
    const laporanRef = useRef<HTMLDivElement>(null);
    // Pengguna yang sudah menggulir ke tombol aksi tetap melihat hasilnya.
    useEffect(() => {
        if (laporan) laporanRef.current?.scrollIntoView({ block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }, [laporan]);
    const urut = draftAktif ? [...daftar].sort((a, b) => Number(b.draft_id === draftAktif) - Number(a.draft_id === draftAktif)) : daftar;

    /** `jagaLaporan`: dipanggil sesudah aksi tulis — pesan hasil aksi itu tidak boleh terhapus. */
    async function simulasikan(entry: Terbit, jagaLaporan = false) {
        setSibuk(`sim-${entry.draft_id}`); if (!jagaLaporan) setLaporan(null);
        try {
            const res = await minta(`/api/promo-rule/from-summary?simulate=${encodeURIComponent(entry.draft_id)}`);
            const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; simulasi: Simulation; persetujuan: Persetujuan };
            if (!res.ok || !body.ok) throw new Error(body.error ?? sebabHttp(res.status));
            setBuka({ entry, sim: body.simulasi, setuju: body.persetujuan });
            setCatatan(body.persetujuan?.catatan ?? "");
        } catch (e) {
            setLaporan({ tone: "neg", judul: `Simulasi belum berhasil. ${e instanceof Error ? e.message : sebabHttp(0)}`, rincian: [] });
        } finally {
            setSibuk(null);
        }
    }

    /** Centang dan/atau unggah bukti; satu pintu karena dikerjakan dalam satu duduk. */
    async function setujui(entry: Terbit, opsi: { centang?: boolean; file?: File | null }) {
        const form = new FormData();
        form.append("draftId", entry.draft_id); form.append("suratProgram", entry.surat_program); form.append("principal", entry.principal); form.append("note", catatan);
        if (opsi.centang !== undefined) form.append("confirmed", String(opsi.centang));
        if (opsi.file) form.append("file", opsi.file);
        const res = await minta("/api/promo-rule/approval", { method: "POST", body: form });
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !body.ok) throw new Error(body.error ?? `Bukti atau pernyataan belum tersimpan. ${sebabHttp(res.status)}`);
        setLaporan({ tone: "pos", judul: opsi.file ? `Bukti “${opsi.file.name}” tersimpan.` : opsi.centang ? "Program dinyatakan benar." : "Pernyataan dicabut.", rincian: [] });
        setDialog(null);
        await simulasikan(entry, true);
    }

    async function unggahBukti(entry: Terbit, file: File) {
        setSibuk("bukti");
        try { await setujui(entry, { file }); } catch (e) { setLaporan({ tone: "neg", judul: e instanceof Error ? e.message : sebabHttp(0), rincian: [] }); } finally { setSibuk(null); }
    }

    async function ajukan(entry: Terbit) {
        const res = await minta("/api/promo-rule/from-summary", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ draftId: entry.draft_id, catatan: pesan.trim() }) });
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; ditolak?: string[]; catatan?: string[]; aturan?: number; suratProgram?: string; versi?: number; status?: StatusPengajuan };
        // Yang DITOLAK tetap diperlihatkan meski pengajuannya gagal: sebabnya itulah yang harus diperbaiki.
        const rincian = [...(body.ditolak ?? []), ...(body.catatan ?? [])];
        if (!res.ok || !body.ok) {
            // Dialog tetap terbuka dan menampilkan sebabnya; daftar yang ditolak juga ada di strip halaman.
            const sebab = body.error ?? `Pengajuan belum tersimpan. ${sebabHttp(res.status)}`;
            setLaporan({ tone: "neg", judul: sebab, rincian });
            throw new Error(sebab);
        }
        setDialog(null);
        setLaporan({ tone: rincian.length ? "warn" : "pos", judul: `${body.aturan} aturan surat ${body.suratProgram} diajukan sebagai versi ${body.versi}. ${body.status === "menunggu_accounting" ? "Isinya sama dengan yang sudah disetujui SM, jadi langsung ke Accounting." : "Menunggu SM, lalu Accounting."}`, rincian });
        muatUlang();
        await simulasikan(entry, true);
    }

    const badge = (e: Terbit) => e.pengajuan ? <StatusBadge tone={TAMPIL_PENGAJUAN[e.pengajuan.status].tone}>{TAMPIL_PENGAJUAN[e.pengajuan.status].label}</StatusBadge>
        : e.sudahDimuat ? <StatusBadge tone="pos">Berlaku</StatusBadge> : null;
    const kolom: Column<Terbit>[] = [
        { key: "surat", header: "Surat", cell: (e) => <><span className="fi-mono">{e.surat_program || "tanpa nomor"}</span><span className="fi-sub">{e.principal}</span></> },
        { key: "program", header: "Program", cell: (e) => <>{e.nama_program || e.title}<span className="fi-sub">{e.kelompok}</span></> },
        { key: "periode", header: "Periode", secondary: true, cell: (e) => <span className="fi-small">{tgl(e.period?.start) || KOSONG} – {tgl(e.period?.end) || KOSONG}</span> },
        { key: "isi", header: "Isi", secondary: true, cell: (e) => <span className="fi-small">{e.programs} program · {e.codes.length} barang</span> },
        { key: "status", header: "Status", cell: (e) => badge(e) ?? <StatusBadge tone="neu">Belum diajukan</StatusBadge> },
        { key: "aksi", header: "Tindakan", cell: (e) => <Button variant="tertiary" icon={<FlaskConical className="fi-icon" aria-hidden />} busy={sibuk === `sim-${e.draft_id}`} onClick={() => void simulasikan(e)}>{buka?.entry.draft_id === e.draft_id ? "Muat ulang simulasi" : "Simulasikan"}</Button> },
    ];

    const s = buka?.sim; const st = buka?.setuju;
    // Status dimuat dibaca dari daftar publikasi terbaru, bukan dari salinan saat simulasi dibuka.
    const entri = buka ? daftar.find((p) => p.draft_id === buka.entry.draft_id) ?? buka.entry : undefined;
    // Selama diperiksa atau sudah diputus, bukti dan pernyataan terkunci (server menolak juga); dikembalikan = terbuka lagi.
    const status = entri?.pengajuan?.status, menunggu = status === "menunggu_sm" || status === "menunggu_accounting";
    const terkunci = status && status !== "dikembalikan" ? "Tidak bisa diubah karena pengajuannya sedang diperiksa atau sudah diputuskan" : undefined;
    const belumSiap = menunggu ? "Pengajuannya masih diperiksa" : !(st?.dicentang && st?.buktiNama) ? "Lengkapi bukti tanda tangan dan pernyataan" : undefined;

    return (
        <Section id="gerbang" title="Langkah berikutnya: persetujuan" subtitle="Order, pemeriksaan faktur, dan Rekap Promo memakai aturan ini sesudah SM dan Accounting menyetujui">
            {laporan && <div className="fi-sect-in" ref={laporanRef}><MessageStrip tone={laporan.tone} title={laporan.judul} onClose={() => setLaporan(null)}>{laporan.rincian.length ? <ul style={{ margin: "4px 0 0", paddingLeft: "1rem" }}>{laporan.rincian.slice(0, 20).map((x) => <li key={x}>{x}</li>)}</ul> : null}</MessageStrip></div>}
            {publikasi.status === "memuat" && !publikasi.data ? <div className="fi-sect-in"><Skeleton rows={3} label="Memuat publikasi" /></div> : (
                <ResponsiveTable<Terbit> title="Publikasi Summary" count={daftar.length} columns={kolom} rows={urut} rowKey={(e) => e.draft_id} status={publikasi.status} error={publikasi.error} onRetry={muatUlang}
                    empty={{ title: "Belum ada publikasi Summary", message: "Terbitkan draf di atas, lalu ajukan ke SM dari sini." }}
                    mobileItem={(e) => <ListItem doc={e.surat_program || "tanpa nomor"} title={e.nama_program || e.title} meta={`${e.programs} program · ${e.codes.length} barang`} badge={badge(e)} onClick={() => void simulasikan(e)} />} />
            )}
            {buka && s && st && (
                <div className="fi-sect-in" style={{ borderTop: "1px solid var(--line)" }}>
                    <h3 className="fi-title-3">Simulasi {buka.entry.surat_program || buka.entry.title} <span className="fi-small fi-subtle">· tidak menyimpan apa pun</span></h3>
                    <HasilSimulasi s={s} />
                    <KeyValues items={[
                        ["Uji dengan faktur nyata", "Hasilnya di atas"],
                        ["Bukti tanda tangan OM dan tim (PDF)", st.buktiNama ? <a href={`/api/promo-rule/approval?draftId=${encodeURIComponent(buka.entry.draft_id)}&file=1`}>{st.buktiNama} ({Math.round(st.buktiUkuran / 1024)} KB) · {st.buktiOleh}</a> : <span className="fi-why">belum ada</span>],
                        ["Pernyataan program benar", st.dicentang ? `dinyatakan oleh ${st.dicentangOleh}${st.dicentangPada ? ` · ${waktuWita(st.dicentangPada)}` : ""}` : <span className="fi-why">belum</span>],
                    ]} />
                    {bolehUbah && (
                        <div className="fi-btnrow">
                            <label className={`fi-btn fi-btn--secondary${sibuk === "bukti" ? " fi-busy" : ""}`} aria-disabled={Boolean(terkunci)} title={terkunci}><Upload className="fi-icon" aria-hidden />{st.buktiNama ? "Ganti bukti bertanda tangan" : "Unggah bukti bertanda tangan (PDF)"}<input type="file" accept=".pdf" className="sr-only" disabled={sibuk === "bukti" || Boolean(terkunci)} onChange={(ev) => { const f = ev.target.files?.[0]; ev.target.value = ""; if (f) void unggahBukti(buka.entry, f); }} /></label>
                            <Button icon={<ShieldCheck className="fi-icon" aria-hidden />} disabled={Boolean(terkunci)} disabledReason={terkunci} onClick={() => setDialog("nyatakan")}>{st.dicentang ? "Cabut pernyataan…" : "Nyatakan program benar…"}</Button>
                            <Button variant="primary" disabled={Boolean(belumSiap)} disabledReason={belumSiap} onClick={() => { setPesan(""); setDialog("ajukan"); }}>{entri?.pengajuan || entri?.sudahDimuat ? "Ajukan versi baru ke SM…" : "Ajukan ke SM…"}</Button>
                            {entri?.pengajuan && <a className="fi-btn fi-btn--tertiary" href={`/persetujuan-promo?id=${entri.pengajuan.id}`}>Buka pengajuan versi {entri.pengajuan.versi}</a>}
                        </div>
                    )}
                </div>
            )}

            {/* Satu catatan varian per layar Summary, hanya Admin (audit No 80 + tinjauan K2: audiens tetap): BL-51 dari Summary; BL-53 pemeriksa kedua selesai lewat Persetujuan Promo. */}
            <div className="fi-sect-in">
                <VariantNote bl="BL-51">
                    Pengaturan Summary punya jalur terbit sendiri, dan yang terbit dari sana tidak masuk Summary final. Usulannya: satu jalur terbit untuk semua.
                </VariantNote>
            </div>

            {buka && st && (
                <ConfirmDialog open={dialog === "nyatakan"} onClose={() => setDialog(null)} tag={st.dicentang ? "Cabut" : "Pernyataan"}
                    title={st.dicentang ? `Cabut pernyataan program ${buka.entry.surat_program}?` : `Nyatakan program ${buka.entry.surat_program} sudah benar?`}
                    confirmLabel={st.dicentang ? "Cabut pernyataan" : "Nyatakan program benar"} onConfirm={() => setujui(buka.entry, { centang: !st.dicentang })}
                    facts={st.dicentang ? [["Akibat", "Tidak bisa diajukan sampai dinyatakan ulang"]] : [["Aturan", `${s?.ruleCount ?? 0} aturan · ${s?.trial.unexplained.length ?? 0} potongan belum dikenali`], ["Tercatat", "Nama Anda dan jam saat ini"]]}>
                    {!st.dicentang && <FormField label="Catatan" help="Opsional, mis. siapa yang memeriksa atau apa yang dikonfirmasi ke principal.">{(a11y) => <input {...a11y} className="fi-input" value={catatan} onChange={(e) => setCatatan(e.target.value)} />}</FormField>}
                </ConfirmDialog>
            )}
            {buka && (
                <ConfirmDialog open={dialog === "ajukan"} onClose={() => setDialog(null)} tag="Persetujuan" title={`Ajukan ${s?.ruleCount ?? 0} aturan ${buka.entry.surat_program} ke SM?`}
                    confirmLabel="Ajukan" onConfirm={() => ajukan(buka.entry)}
                    description={entri?.sudahDimuat ? <MessageStrip tone="warn" title="Surat ini sudah berlaku.">Versi baru mengganti seluruh aturan surat ini mulai tanggal berlakunya, termasuk yang diketik atau dari Excel. Sampai Accounting menyetujui, aturan sekarang tetap dipakai.</MessageStrip> : undefined}
                    facts={[["Aturan", String(s?.ruleCount ?? 0)], ["Ditolak", s?.refused.length ? `${s.refused.length} program (tidak ikut diajukan)` : "Tidak ada"], ["Urutan", "SM, lalu Accounting"], ["Berlaku", "Sesudah Accounting menyetujui, dalam periode suratnya"]]}>
                    <FormField label="Catatan untuk pemeriksa" help="Opsional, mis. apa yang berubah dari surat sebelumnya.">{(a11y) => <input {...a11y} className="fi-input" maxLength={500} value={pesan} onChange={(e) => setPesan(e.target.value)} />}</FormField>
                </ConfirmDialog>
            )}
        </Section>
    );
}
