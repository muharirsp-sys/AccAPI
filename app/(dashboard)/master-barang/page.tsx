/*
 * Tujuan: Master Barang per principal (Fiori): satu ruang kerja dengan bagian Form Fix, Sumber, Kamus Kode, dan Pemeriksaan.
 *   Finalisasi, adaptasi master lama, dan simpan Kamus Kode lewat dialog konfirmasi yang menyebut jumlah dan akibatnya.
 *   Owner 29 Des 2026: Form Master Barang diunggah langsung, tiap barang bisa diubah atau dibuang, dan temuan nama serta kode terhadap Accurate dipastikan dulu sebelum Siap.
 *   Barang baru cukup kode principal, barcode, dan nama: SuPer AI membagi namanya, sistem memberi kode yang belum terpakai, dan hasilnya tampil untuk diperiksa.
 * Caller: Route dashboard /master-barang melalui SidebarLayout/RBAC.
 * Dependensi: /api/master-barang (GET daftar/detail/ekspor/sumber, POST aksi + unggah), komponen Fiori, lib/tampil, lucide-react.
 * Main Functions: MasterBarangPage, BarangBaru, HasilBaru, IsianBarang.
 * Side Effects: Fetch API, unggah/unduh berkas, adaptasi master lama (menulis ulang banyak berkas), update Kamus Kode, konfirmasi 3 tahap.
 */
"use client";

import { Fragment, useEffect, useRef, useState, type ClipboardEvent } from "react";
import Link from "next/link";
import { Download, PackagePlus, RefreshCcw, Save, TriangleAlert, Upload, CircleCheck } from "lucide-react";
import { FioriScope } from "@/components/fiori/Scope";
import {
    Button, EmptyState, ErrorState, ListItem, MessageStrip, ObjectPageHeader, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone,
} from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { sebabHttp } from "@/lib/tampil";

type MasterListItem = { id: string; principleCode: string; principleName: string; status: string; revision: number; itemCount: number; updatedAt: string };
type SourceItem = Partial<Record<BagianBarang, string>> & { sourceRow?: number; sourcePage?: number; kodePcpl?: string; kelompokPcpl?: string; namaBarang: string; satuan?: string; confidence?: number; reviewNotes?: string[] };
type CodebookEntry = { key: string; level: string; scope: string; sourceName: string; name: string; code: string; generated: boolean };
type QcIssue = { severity: "error" | "warning" | "info"; code: string; row?: number; message: string };
type MasterDetail = MasterListItem & {
    principleNameNorm: string; awalan: string; revisionHash: string; sourceItems: SourceItem[]; codebook: CodebookEntry[]; formRows: Array<Record<string, string | number>>;
    qc: { errors: number; warnings: number; over50: number; invalidCodeLength: number; lowConfidence: number; duplicateCodes: number; gramasiNearDup: number; perluPasti?: number; issues: QcIssue[] };
    confirmationState: Partial<Record<JenisKonfirmasi, Confirmation>>;
    sources: Array<{ id: string; fileName: string; mimeType: string; fileSize: number; sha256: string; sourceKind: string; extraction: Record<string, unknown>; createdAt: string }>;
    audits: Array<{ id: string; action: string; detail: Record<string, unknown>; createdAt: string }>;
};
type Confirmation = { count: number; complete: boolean; bulk?: boolean; candidates?: Array<{ id: string; principleName: string; score: number }> };
type JenisKonfirmasi = "similarity" | "len50" | "gramasi" | "nama";
type Tab = "form" | "source" | "codebook" | "qc";
type Dialog = "adaptasi" | "finalisasi" | "kamus" | "barang" | "buang" | null;
/** Bagian barang yang bisa diubah satu per satu, dengan kolom Form Fix yang menampilkannya. */
const BAGIAN = [["klp", "Nama KLP (merek)", "namaKlp"], ["subKlp", "Sub KLP", "namaSubKlp"], ["subKlp2", "Sub KLP2", "namaSubKlp2"], ["aroma", "Aroma, rasa, atau varian", "namaAroma"], ["gramasi", "Gramasi", "namaGramasi"],
    ["isiCtn", "Isi per karton", "isiCtn"], ["kemasan", "Kemasan", "namaKemasan"], ["promo", "Promo", "namaPromo"], ["ketTambahan", "Keterangan tambahan", "ketTambahan"], ["revisi", "Tanda revisi", "kodeRevisi"]] as const;
type BagianBarang = (typeof BAGIAN)[number][0];
type IsiBarang = Record<BagianBarang, string>;
/** Isian awal memakai nama dari sumber; bagian yang kosong di sumber memakai nama yang tampil di Form Fix. */
const isiBarangAwal = (item: SourceItem | undefined, row: Record<string, string | number> | undefined) =>
    Object.fromEntries(BAGIAN.map(([key, , kolom]) => [key, String(item?.[key] || row?.[kolom] || "").toUpperCase()])) as IsiBarang;
type Pesan = { tone: "pos" | "warn" | "neg"; teks: string };
/** Barang baru cukup tiga isian ini, urutannya sama dengan kolom yang ditempel dari Excel. */
const ISIAN_BARU = [["kodePcpl", "Kode Barang Principal"], ["barcode", "Barcode"], ["namaBarang", "Nama Barang"]] as const;
type BarisBaru = Record<(typeof ISIAN_BARU)[number][0], string>;
const BARIS_KOSONG: BarisBaru = { kodePcpl: "", barcode: "", namaBarang: "" };
// Samakan dengan MAKS_BARANG di lib/master-barang/uraikan.ts (modul server).
const MAKS_BARANG = 60;

// Samakan dengan NAMA_WIN_MAX di lib/master-barang/engine.ts (engine tidak diimpor ke
// client karena memakai node:crypto).
const NAMA_WIN_MAX = 70;

const FORM_COLUMNS: Array<[string, string]> = [
    ["no", "NO"], ["kodePcpl", "Kode Pcpl"], ["kelompokPcpl", "Klp Brg Pcpl"], ["namaBarangPrinciple", "Nama Barang Principle"],
    ["isiCtn", "ISI/CTN"], ["ketTambahan", "Ket. Tambahan / Pembantu"], ["satuanFixWin", "SATUAN Fix Win"], ["namaKelompokWin", "Nama Kelompok Win"],
    ["kodeKelompokWin", "Kode Kelompok Win"], ["kodeBarangWin2", "Kode Barang"], ["len15", "Panjang Kode"], ["namaWin", "Nama Barang"], ["len50", "Panjang Nama"],
    ["namaPcpl", "Nama Pcpl"], ["kodePcplWin", "Kode Principle Win"], ["namaKlp", "Nama KLP"], ["kodeKlp", "Kode KLP"],
    ["namaSubKlp", "Nama Sub KLP"], ["kodeSubKlp", "Kode Sub KLP"], ["namaSubKlp2", "Nama Sub KLP2"], ["kodeSubKlp2", "Kode Sub KLP2"],
    ["namaAroma", "Nama Aroma/Rasa"], ["kodeAroma", "Kode Aroma"], ["namaGramasi", "Nama Gramasi / Pack"], ["kodeGramasi", "Kode Gramasi"],
    ["namaKemasan", "Nama Jenis Kemasan"], ["kodeKemasan", "Kode Kemasan"], ["namaPromo", "Nama Promo"], ["kodePromo", "Kode Promo"],
    ["namaSachet", "Sachet"], ["kodeSachet", "Kode Sachet"], ["ketTambahan2", "KET TAMBAHAN2"], ["ketGolongan", "KET. GOLONGAN"], ["kodeGolongan", "Kode Golongan"], ["kodeRevisi", "Tanda Kode Revisi"],
    ["hargaDistributorInclude", "Harga Distributor (Incl)"], ["hargaDistributorExclude", "Harga Distributor (Excl)"],
    ["hargaWholesalerInclude", "Harga Wholesaler (Incl)"], ["hargaWholesalerExclude", "Harga Wholesaler (Excl)"],
    ["hargaRetailerInclude", "Harga Retailer (Incl)"], ["hargaRetailerExclude", "Harga Retailer (Excl)"],
    ["hargaSupermarketInclude", "Harga Supermarket (Incl)"], ["hargaSupermarketExclude", "Harga Supermarket (Excl)"],
    ["hargaBujInclude", "Harga BUJ (Incl)"], ["hargaBujExclude", "Harga BUJ (Excl)"], ["marginPersen", "Margin %"],
];
// Kolom angka rata kanan dan tabular supaya bisa dibandingkan antarbaris.
const KOLOM_ANGKA = new Set(["no", "isiCtn", "len15", "len50", "marginPersen", ...FORM_COLUMNS.map(([key]) => key).filter((key) => key.startsWith("harga"))]);

// Status master: ikon + label + nada (bukan warna saja). Status di luar daftar tampil sebagai "tidak dikenal", bukan disamarkan jadi Draf.
const STATUS_MASTER: Record<string, { label: string; tone: Tone }> = {
    ready: { label: "Siap", tone: "pos" }, review: { label: "Perlu tinjau", tone: "warn" },
    blocked_similarity: { label: "Nama mirip", tone: "neg" }, draft: { label: "Draf", tone: "neu" },
};
const statusMaster = (status: string) => STATUS_MASTER[status] ?? { label: "Status tidak dikenal", tone: "neu" as Tone };
const TABS: Array<{ key: Tab; label: string }> = [
    { key: "form", label: "Form Fix" }, { key: "source", label: "Sumber" }, { key: "codebook", label: "Kamus Kode" }, { key: "qc", label: "Pemeriksaan" },
];
// position:relative supaya teks sr-only di dalam tabel lebar terpotong wadah gulir, bukan melebarkan halaman.
const GULIR_TABEL = { overflow: "auto", maxHeight: "68vh", position: "relative" } as const;

async function jsonFetch(url: string, init?: RequestInit) {
    const response = await fetch(url, { credentials: "include", ...init }).catch(() => { throw new Error(sebabHttp(0)); });
    const data = await response.json().catch(() => ({}));
    if (response.status >= 500) {
        // Galat 5xx dari route bisa berisi teks teknis (mis. query SQL): rincian ke konsol, layar memakai kalimat sebab (audit desain 001, Fase 3).
        if (data.error) console.error(`master-barang ${url}:`, data.error);
        throw new Error(response.status === 504 && data.error ? data.error : sebabHttp(response.status)); // 504 dari route = kalimat batas waktu kita sendiri
    }
    if (!response.ok || !data.ok) throw new Error(data.error || sebabHttp(response.status));
    return data;
}

export default function MasterBarangPage() {
    const [masters, setMasters] = useState<MasterListItem[]>([]);
    const [selectedId, setSelectedId] = useState("");
    const [muatan, setMuatan] = useState<MasterDetail | null>(null);
    // Rincian hanya dipakai bila milik principal yang sedang dipilih: selama yang baru dimuat, tombol principal lama tidak tampil.
    const detail = muatan?.id === selectedId ? muatan : null;
    const pilihan = useRef(""); // principal terpilih TERKINI, dibaca sesudah menunggu server
    const [tab, setTab] = useState<Tab>("form");
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState("");
    const [newName, setNewName] = useState("");
    const [newCode, setNewCode] = useState("");
    const [newAwalan, setNewAwalan] = useState("");
    const [awalanDraft, setAwalanDraft] = useState("");
    /** Barang yang sedang diubah: nomor barisnya di Form Fix, isian awal, dan isian sekarang. */
    const [barang, setBarang] = useState<{ no: number; awal: IsiBarang; isi: IsiBarang } | null>(null);
    const [codebookDraft, setCodebookDraft] = useState<CodebookEntry[]>([]);
    const [baru, setBaru] = useState<BarisBaru[]>([BARIS_KOSONG]);
    /** Banyaknya barang sebelum penambahan terakhir di master ini; barang sesudahnya ditampilkan sebagai hasil. */
    const [sebelumBaru, setSebelumBaru] = useState<number | null>(null);
    const [galatMuat, setGalatMuat] = useState<string | null>(null);
    const [galatDetail, setGalatDetail] = useState<string | null>(null);
    const [galatBuat, setGalatBuat] = useState<string | null>(null);
    const [galatBaru, setGalatBaru] = useState<string | null>(null);
    const [pesan, setPesan] = useState<Pesan | null>(null);
    const [dialog, setDialog] = useState<Dialog>(null);

    const pilih = (id: string) => {
        if (id !== pilihan.current) { setGalatDetail(null); setBaru([BARIS_KOSONG]); setSebelumBaru(null); setGalatBaru(null); }
        pilihan.current = id;
        setSelectedId(id);
    };
    /** Jawaban yang datang sesudah pindah principal dibuang, supaya tidak menimpa rincian principal yang sekarang. */
    const pakaiDetail = (master: MasterDetail) => {
        if (master.id !== pilihan.current) return;
        setMuatan(master);
        setCodebookDraft(master.codebook || []);
        setAwalanDraft(master.awalan || "");
        setGalatDetail(null);
    };
    const loadList = async () => {
        const data = await jsonFetch("/api/master-barang");
        setMasters(data.masters || []);
        const next = pilihan.current || data.masters?.[0]?.id || "";
        if (next) pilih(next);
        return next;
    };
    const loadDetail = async (id: string) => pakaiDetail((await jsonFetch(`/api/master-barang?id=${encodeURIComponent(id)}`)).master);
    const bukaDetail = (id: string) => loadDetail(id).catch((error) => { if (id === pilihan.current) setGalatDetail(error.message); });
    const refresh = async () => {
        setLoading(true);
        try { const next = await loadList(); if (next) await bukaDetail(next); setGalatMuat(null); }
        catch (error) { setGalatMuat(error instanceof Error ? error.message : "Master barang gagal dimuat."); }
        finally { setLoading(false); }
    };

    useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const post = async (action: string, payload: Record<string, unknown> = {}) => {
        setBusy(action);
        try {
            const data = await jsonFetch("/api/master-barang", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...payload }) });
            if (data.master) { if (action === "create") pilih(data.master.id); pakaiDetail(data.master); await loadList(); }
            return data;
        } finally { setBusy(""); }
    };

    const create = async () => {
        setGalatBuat(null);
        if (!newName.trim()) { setGalatBuat("Nama principal wajib diisi."); return; }
        try {
            const data = await post("create", { principleName: newName, principleCode: newCode, awalan: newAwalan });
            setNewName(""); setNewCode(""); setNewAwalan("");
            setPesan(data.master.status === "blocked_similarity"
                ? { tone: "warn", teks: "Nama mirip ditemukan. Selesaikan 3 konfirmasi." }
                : { tone: "pos", teks: "Draf master barang dibuat." });
        } catch (error) { setGalatBuat(error instanceof Error ? error.message : "Master belum terbuat."); }
    };

    const upload = async (file: File | null) => {
        if (!file || !detail) return;
        setBusy("upload");
        setPesan(null);
        const form = new FormData(); form.append("masterId", detail.id); form.append("file", file);
        try {
            const data = await jsonFetch("/api/master-barang", { method: "POST", body: form });
            pakaiDetail(data.master); setSebelumBaru(null); await loadList();
            setPesan({ tone: "pos", teks: [`${detail.principleName}: ${data.extracted} barang terbaca.`, data.catatan, "Lihat bagian Pemeriksaan sebelum master dipakai."].filter(Boolean).join(" ") });
        } catch (error) { setPesan({ tone: "neg", teks: `${detail.principleName}: berkas belum terunggah. ${error instanceof Error ? error.message : sebabHttp(0)}` }); }
        finally { setBusy(""); }
    };

    const tambahBaru = async () => {
        if (!detail) return;
        const items = baru.filter((x) => Object.values(x).some((v) => v.trim())), sebelum = detail.formRows.length;
        setGalatBaru(null); setPesan(null);
        if (!items.length) { setGalatBaru("Isi minimal satu nama barang."); return; }
        try {
            const { ditambah, ai, dilewati } = await post("manual_items", { masterId: detail.id, items });
            setBaru([BARIS_KOSONG]); setSebelumBaru(sebelum);
            setPesan({ tone: ai === ditambah ? "pos" : "warn", teks: [`${ditambah} barang ditambahkan.`,
                ai === ditambah ? "Namanya dibagi SuPer AI." : ai ? `${ai} dibagi SuPer AI, ${ditambah - ai} dibagi memakai aturan nama.` : "Kali ini namanya dibagi memakai aturan, tanpa SuPer AI. Periksa lebih teliti.",
                dilewati ? `${dilewati} dilewati karena sudah ada di master ini.` : "", "Yang keliru diperbaiki lewat tombol Ubah, kodenya dihitung ulang."].filter(Boolean).join(" ") });
        } catch (error) { setGalatBaru(error instanceof Error ? error.message : "Barang belum tertambah."); }
    };

    const catatKonfirmasi = async (kind: JenisKonfirmasi) => {
        if (!detail) return;
        try {
            const data = await post(`confirm_${kind}`, { masterId: detail.id });
            await loadDetail(detail.id); await loadList();
            setPesan({ tone: "pos", teks: `Konfirmasi ${data.confirmation.count} dari 3 dicatat${data.confirmation.complete ? ". Selesai." : "."}` });
        } catch (error) { setPesan({ tone: "neg", teks: `Konfirmasi belum tercatat. ${error instanceof Error ? error.message : sebabHttp(0)}` }); }
    };

    const saveCodebook = async () => {
        if (!detail) return;
        await post("update_codebook", { masterId: detail.id, codebook: codebookDraft, awalan: awalanDraft });
        setDialog(null);
        setPesan({ tone: "pos", teks: "Kamus Kode disimpan. Form Fix dihitung ulang." });
    };

    const ubahBarang = async () => {
        if (!detail || !barang) return;
        const ubah = Object.fromEntries(BAGIAN.filter(([key]) => barang.isi[key] !== barang.awal[key]).map(([key]) => [key, barang.isi[key]]));
        const data = await post("update_item", { masterId: detail.id, revision: detail.revision, no: barang.no, ubah });
        const row = (data.master as MasterDetail).formRows[barang.no - 1];
        setDialog(null);
        setPesan({ tone: "pos", teks: `Baris ${barang.no} diubah menjadi ${row?.kodeBarangWin2} ${row?.namaWin}.` });
    };
    const buangBarang = async () => {
        if (!detail || !barang) return;
        await post("update_item", { masterId: detail.id, revision: detail.revision, no: barang.no, buang: true });
        setDialog(null);
        setSebelumBaru((n) => (n !== null && barang.no <= n ? n - 1 : n));
        setPesan({ tone: "pos", teks: `Baris ${barang.no} dibuang dari master ini.` });
    };

    const finalize = async () => {
        if (!detail) return;
        await post("finalize", { masterId: detail.id });
        setDialog(null);
        setPesan({ tone: "pos", teks: "Master barang berstatus Siap." });
    };

    const adaptLegacy = async () => {
        setBusy("adapt_legacy");
        try {
            const data = await jsonFetch("/api/master-barang", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "adapt_legacy" }) });
            setDialog(null);
            setPesan({ tone: data.report.failed > 0 ? "warn" : "pos", teks: `Penyesuaian selesai: ${data.report.adapted} file disesuaikan, ${data.report.unchanged} tetap, ${data.report.failed} gagal.` });
            await refresh();
        } finally { setBusy(""); }
    };

    const ubahBaris = (no: number) => {
        if (!detail) return;
        const awal = isiBarangAwal(detail.sourceItems[no - 1], detail.formRows[no - 1]);
        setBarang({ no, awal, isi: awal }); setDialog("barang");
    };

    const similarity = detail?.confirmationState.similarity;
    const len50 = detail?.confirmationState.len50;
    const gramasi = detail?.confirmationState.gramasi;
    const namaPasti = detail?.confirmationState.nama;
    const barisBarang = barang ? detail?.formRows[barang.no - 1] : undefined;
    const barangBerubah = barang !== null && BAGIAN.some(([key]) => barang.isi[key] !== barang.awal[key]);
    const kamusBerubah = detail !== null && (awalanDraft !== (detail.awalan || "") || JSON.stringify(codebookDraft) !== JSON.stringify(detail.codebook || []));
    const status = detail ? statusMaster(detail.status) : null;
    const tidakBisaUnggah = busy === "upload" || detail?.status === "blocked_similarity";
    const kartuQc: Array<[string, number, Tone]> = detail ? [
        ["Kesalahan", detail.qc.errors, "neg"], ["Peringatan", detail.qc.warnings, "warn"], [`Nama lebih dari ${NAMA_WIN_MAX} karakter`, detail.qc.over50, "warn"],
        ["Kode bukan 14 karakter", detail.qc.invalidCodeLength, "neg"], ["Keyakinan baca rendah", detail.qc.lowConfidence, "warn"], ["Gramasi mirip", detail.qc.gramasiNearDup ?? 0, "warn"],
    ] : [];
    const nadaTemuan: Record<QcIssue["severity"], { tone: Tone; label: string }> = { error: { tone: "neg", label: "Kesalahan" }, warning: { tone: "warn", label: "Peringatan" }, info: { tone: "info", label: "Info" } };

    return (
        <FioriScope>
            <div className="fi-page">
                <header className="fi-page-head">
                    <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Pengaturan</span></li><li><span aria-current="page">Master Barang</span></li></ol></nav>
                    <div className="fi-page-bar">
                        <h1>Master Barang</h1>
                        <span className="fi-spacer" />
                        <Button icon={<RefreshCcw className="fi-icon" aria-hidden />} disabled={Boolean(busy)} disabledReason="Tunggu proses yang sedang berjalan" onClick={() => setDialog("adaptasi")}>Sesuaikan master lama…</Button>
                    </div>
                    <p>Daftar barang tiap principal, dibandingkan dengan semua barang Accurate supaya tidak ada barang atau nama ganda. Barang di sini belum ditulis ke Accurate.</p>
                </header>

                {pesan && <MessageStrip tone={pesan.tone} title={pesan.teks} onClose={() => setPesan(null)} />}
                {galatMuat && masters.length > 0 && (
                    <MessageStrip tone="neg" title="Gagal memuat ulang. Yang tampil adalah hasil sebelumnya.">{galatMuat} <Button variant="tertiary" onClick={() => void refresh()}>Coba lagi</Button></MessageStrip>
                )}

                {galatMuat && masters.length === 0 && !loading ? (
                    <div className="fi-panel"><ErrorState title="Daftar master barang gagal dimuat" message={galatMuat} onRetry={() => void refresh()} /></div>
                ) : (
                    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
                        <div className="grid gap-4">
                            <Section title="Buat master baru">
                                <div className="fi-sect-in">
                                    <p className="fi-small fi-muted" style={{ margin: 0 }}>Principal baru didaftarkan dulu di <Link href="/data-principal">Data Principal</Link>, lengkap dengan Kode Master Barang 2 karakter.</p>
                                    <FormField label="Nama principal" required error={galatBuat ?? undefined}>
                                        {(a11y) => <input {...a11y} className="fi-input" value={newName} placeholder="mis. PRINCIPLE A" onChange={(event) => setNewName(event.target.value)} />}
                                    </FormField>
                                    <FormField label="Kode Master Barang" help="2 karakter, sesuai Data Principal.">
                                        {(a11y) => <input {...a11y} className="fi-input fi-mono" value={newCode} maxLength={2} onChange={(event) => setNewCode(event.target.value.toUpperCase().slice(0, 2))} />}
                                    </FormField>
                                    <FormField label="Awalan nama barang" help="Singkatan di depan nama barang, misalnya KNF. Kosongkan bila nama barang sudah memakai mereknya.">
                                        {(a11y) => <input {...a11y} className="fi-input" value={newAwalan} maxLength={20} onChange={(event) => setNewAwalan(event.target.value.toUpperCase())} />}
                                    </FormField>
                                    <div className="fi-btnrow">
                                        <Button variant="primary" icon={<PackagePlus className="fi-icon" aria-hidden />} busy={busy === "create"} onClick={create}>Buat master</Button>
                                    </div>
                                </div>
                            </Section>

                            <Section title="Master tersimpan" subtitle={masters.length ? `${masters.length} master` : undefined}>
                                {loading && masters.length === 0 ? <div className="fi-sect-in"><Skeleton rows={4} label="Memuat daftar master" /></div>
                                    : masters.length === 0 ? <EmptyState title="Belum ada master" message="Buat master pertama lewat formulir di atas." />
                                    : (
                                        <ul className="fi-list" style={{ display: "block", maxHeight: "64vh", overflowY: "auto" }} aria-label="Daftar master barang">
                                            {masters.map((master) => {
                                                const s = statusMaster(master.status);
                                                return (
                                                    <li key={master.id} className="fi-wl-row">
                                                        <ListItem nama={master.principleName} title={master.principleCode}
                                                            meta={`${master.itemCount} barang, revisi ${master.revision}`}
                                                            badge={<StatusBadge tone={s.tone} wrap>{s.label}</StatusBadge>} current={selectedId === master.id} onClick={() => { if (master.id !== selectedId) { pilih(master.id); void bukaDetail(master.id); } }} />
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    )}
                            </Section>
                        </div>

                        <div className="grid min-w-0 gap-4">
                            {galatDetail ? <MessageStrip tone="neg" title="Master ini gagal dimuat.">{galatDetail} <Button variant="tertiary" onClick={() => void bukaDetail(selectedId)}>Coba lagi</Button></MessageStrip>
                                : !detail && (loading || selectedId) ? <div className="fi-panel"><Skeleton rows={6} label="Memuat master barang" /></div>
                                : !detail || !status ? <div className="fi-panel"><EmptyState title="Belum ada master yang dipilih" message="Pilih master di daftar, atau buat yang baru." /></div>
                                : (
                                    <>
                                        <ObjectPageHeader headingLevel={2} title={detail.principleName} status={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
                                            attributes={[
                                                { label: "Kode", value: <span className="fi-mono">{detail.principleCode}</span> },
                                                { label: "Item", value: detail.formRows.length }, { label: "Revisi", value: detail.revision }, { label: "Sumber", value: detail.sources.length },
                                            ]}
                                            actions={<>
                                                <label className="fi-btn fi-btn--secondary" aria-disabled={tidakBisaUnggah || undefined} title={detail.status === "blocked_similarity" ? "Selesaikan 3 konfirmasi nama mirip dulu" : undefined}>
                                                    <Upload className="fi-icon" aria-hidden />{busy === "upload" ? "Memproses…" : "Unggah sumber"}
                                                    <input type="file" className="sr-only" disabled={tidakBisaUnggah} accept=".pdf,.xlsx,.xls,.csv,.tsv,.png,.jpg,.jpeg,.webp" onChange={(event) => { void upload(event.target.files?.[0] || null); event.target.value = ""; }} />
                                                </label>
                                                <a className="fi-btn fi-btn--secondary" href={`/api/master-barang?id=${detail.id}&export=1`}><Download className="fi-icon" aria-hidden />Unduh Excel 4 sheet</a>
                                                <Button variant="primary" icon={<CircleCheck className="fi-icon" aria-hidden />} onClick={() => setDialog("finalisasi")}>Finalisasi…</Button>
                                            </>} />

                                        {detail.status === "blocked_similarity" && similarity && (
                                            <MessageStrip tone="neg" title="Nama principal mirip master yang sudah ada.">
                                                {similarity.candidates?.map((item) => `${item.principleName} (${Math.round(item.score * 100)}%)`).join(", ")}. Sumber belum bisa diunggah sampai 3 konfirmasi selesai. Konfirmasi {similarity.count} dari 3; tiap klik dicatat di riwayat.{" "}
                                                <Button variant="negative" busy={busy === "confirm_similarity"} onClick={() => void catatKonfirmasi("similarity")}>{`Saya tetap lanjut, tahap ${Math.min(3, similarity.count + 1)} dari 3`}</Button>
                                            </MessageStrip>
                                        )}

                                        <div className="fi-segs" role="group" aria-label="Bagian master">
                                            {TABS.map((item) => (
                                                <button key={item.key} type="button" aria-pressed={tab === item.key} onClick={() => setTab(item.key)}>
                                                    {item.label}{item.key === "qc" && detail.qc.warnings + detail.qc.errors > 0 ? ` (${detail.qc.warnings + detail.qc.errors})` : ""}
                                                </button>
                                            ))}
                                        </div>

                                        {tab === "form" && (<>
                                            <BarangBaru baris={baru} ubah={(x) => { setBaru(x); setGalatBaru(null); }} galat={galatBaru} sibuk={busy === "manual_items"} tertahan={detail.status === "blocked_similarity" ? "Selesaikan 3 konfirmasi nama mirip dulu" : busy ? "Tunggu proses yang sedang berjalan" : undefined} kirim={() => void tambahBaru()} />
                                            {sebelumBaru !== null && detail.formRows.length > sebelumBaru && <HasilBaru detail={detail} dari={sebelumBaru} sibuk={Boolean(busy)} ubah={ubahBaris} />}
                                            <Section title="Form Fix" subtitle="Satu barang diubah lewat tombol Ubah. Nama atau kode yang dipakai banyak barang diubah di Kamus Kode.">
                                                {detail.formRows.length === 0 ? <EmptyState title="Form Fix masih kosong" message="Unggah Form Master Barang lewat tombol Unggah sumber, atau isi barangnya di atas." /> : (
                                                    <div className="fi-tablescroll" tabIndex={0} role="group" aria-label="Form Fix" style={GULIR_TABEL}>
                                                        <table className="fi-table">
                                                            <caption className="sr-only">Form Fix</caption>
                                                            <thead><tr><th scope="col"><span className="sr-only">Ubah barang</span></th>{FORM_COLUMNS.map(([key, label]) => <th key={key} scope="col" className={KOLOM_ANGKA.has(key) ? "fi-end" : undefined}>{label}</th>)}</tr></thead>
                                                            <tbody>{detail.formRows.map((row, index) => (
                                                                <tr key={`${row.kodeBarangWin2 || index}-${index}`}>
                                                                    <td><Button variant="tertiary" disabled={Boolean(busy)} onClick={() => ubahBaris(index + 1)}>Ubah<span className="sr-only"> baris {index + 1}</span></Button></td>
                                                                    {FORM_COLUMNS.map(([key]) => {
                                                                        const nilai = String(row[key] ?? "");
                                                                        const lewat = key === "len50" && Number(row[key]) > NAMA_WIN_MAX;
                                                                        return (
                                                                            <td key={key} className={KOLOM_ANGKA.has(key) ? "fi-end" : undefined} title={nilai.length > 40 ? nilai : undefined}
                                                                                style={{ maxWidth: 280, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", ...(lewat ? { background: "var(--warn-bg)", color: "var(--warn)", fontWeight: 600 } : null) }}>
                                                                                {lewat && <TriangleAlert className="fi-icon" aria-hidden style={{ width: 12, height: 12, marginRight: 4, verticalAlign: "-1px" }} />}
                                                                                {nilai}{lewat && <span className="sr-only"> (melebihi {NAMA_WIN_MAX} karakter)</span>}
                                                                            </td>
                                                                        );
                                                                    })}
                                                                </tr>
                                                            ))}</tbody>
                                                        </table>
                                                    </div>
                                                )}
                                            </Section>
                                        </>)}

                                        {tab === "source" && (
                                            <>
                                                <Section title="Sumber" subtitle={`${detail.sources.length} berkas`}>
                                                    {detail.sources.length === 0 ? <EmptyState title="Belum ada sumber" message="Unggah Form Master Barang (Excel) lewat tombol Unggah sumber di atas. Daftar harga principal berbentuk Excel atau PDF juga bisa dibaca." /> : (
                                                        <div className="fi-dflow">
                                                            {detail.sources.map((source) => (
                                                                <a key={source.id} className="fi-dnode" href={`/api/master-barang?id=${detail.id}&sourceId=${source.id}`} title={`Dibaca dengan: ${String(source.extraction.engine || "adapter")}`}>
                                                                    <b>{source.fileName}</b>
                                                                    <span>{source.sourceKind} · {(source.fileSize / 1024).toFixed(1)} KB</span>
                                                                </a>
                                                            ))}
                                                        </div>
                                                    )}
                                                </Section>

                                                <Section title="Item dari sumber" subtitle={`${detail.sourceItems.length} item`}>
                                                    {detail.sourceItems.length === 0 ? <EmptyState title="Belum ada item dari sumber" message="Item muncul setelah sumber diunggah atau barang baru ditambahkan di Form Fix." /> : (
                                                        <div className="fi-tablescroll" tabIndex={0} role="group" aria-label="Item dari sumber" style={GULIR_TABEL}>
                                                            <table className="fi-table">
                                                                <caption className="sr-only">Item dari sumber</caption>
                                                                <thead><tr><th scope="col">Sumber</th><th scope="col">Nama barang</th><th scope="col">Isi</th><th scope="col">Gramasi</th><th scope="col">Kemasan</th><th scope="col" className="fi-end">Keyakinan baca</th></tr></thead>
                                                                <tbody>{detail.sourceItems.map((item, index) => (
                                                                    <tr key={index}>
                                                                        <td>{item.sourcePage ? `Hal. ${item.sourcePage}` : item.sourceRow ? `Baris ${item.sourceRow}` : "Manual"}</td>
                                                                        <td>{item.namaBarang}</td><td>{item.isiCtn || ""}</td><td>{item.gramasi || ""}</td><td>{item.kemasan || ""}</td>
                                                                        <td className="fi-end">{Math.round(Number(item.confidence ?? 1) * 100)}%</td>
                                                                    </tr>
                                                                ))}</tbody>
                                                            </table>
                                                        </div>
                                                    )}
                                                </Section>
                                            </>
                                        )}

                                        {tab === "codebook" && (
                                            <Section title="Kamus Kode" subtitle="kemasan selalu mulai dari 1 per KLP"
                                                actions={<Button variant="primary" icon={<Save className="fi-icon" aria-hidden />} disabled={!kamusBerubah} disabledReason={kamusBerubah ? undefined : "Belum ada yang diubah"} onClick={() => setDialog("kamus")}>Simpan kamus…</Button>}>
                                                <div className="fi-sect-in">
                                                    <p className="fi-small fi-muted">Menyimpan kamus menghitung ulang Form Fix dan membatalkan persetujuan nama lebih dari {NAMA_WIN_MAX} karakter yang lama.</p>
                                                    <div className="fi-formgrid">
                                                        <FormField label="Awalan nama barang" help="Dipakai di depan nama barang, kecuali barang dari Form Master Barang yang memakai kolom Nama Pcpl di formnya. Boleh kosong.">
                                                            {(a11y) => <input {...a11y} className="fi-input" value={awalanDraft} maxLength={20} onChange={(event) => setAwalanDraft(event.target.value.toUpperCase())} />}
                                                        </FormField>
                                                    </div>
                                                </div>
                                                {codebookDraft.length === 0 ? <EmptyState title="Kamus Kode masih kosong" message="Kamus terisi setelah sumber diunggah." /> : (
                                                    <div className="fi-tablescroll" tabIndex={0} role="group" aria-label="Kamus Kode" style={GULIR_TABEL}>
                                                        <table className="fi-table">
                                                            <caption className="sr-only">Kamus Kode</caption>
                                                            <thead><tr><th scope="col">Tingkat</th><th scope="col">Berlaku untuk</th><th scope="col">Nama sumber</th><th scope="col">Nama hasil</th><th scope="col">Kode</th></tr></thead>
                                                            <tbody>{codebookDraft.map((entry, index) => (
                                                                <tr key={entry.key}>
                                                                    <td><span className="fi-mono">{entry.level}</span></td>
                                                                    <td className="fi-small">{entry.scope || "Tanpa induk"}</td>
                                                                    <td className="fi-small">{entry.sourceName || "Kosong"}</td>
                                                                    <td><input className="fi-input" style={{ minWidth: "9rem" }} aria-label={`Nama hasil baris ${index + 1}`} value={entry.name} onChange={(event) => setCodebookDraft((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, name: event.target.value.toUpperCase() } : row))} /></td>
                                                                    <td><input className="fi-input fi-mono" style={{ width: "5.5rem" }} aria-label={`Kode baris ${index + 1}`} value={entry.code} onChange={(event) => setCodebookDraft((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, code: event.target.value.replace(/\D/g, "").slice(0, 4) } : row))} /></td>
                                                                </tr>
                                                            ))}</tbody>
                                                        </table>
                                                    </div>
                                                )}
                                            </Section>
                                        )}

                                        {tab === "qc" && (
                                            <Section title="Pemeriksaan" subtitle={detail.qc.issues.length ? `${detail.qc.issues.length} temuan` : undefined}>
                                                <div className="fi-sect-in">
                                                    <div className="fi-kcards">
                                                        {kartuQc.map(([label, nilai, tone]) => (
                                                            <div key={label} className="fi-kc" data-tone={nilai > 0 ? tone : undefined}><span>{label}</span><b style={{ fontSize: "1.25rem" }}>{nilai}</b></div>
                                                        ))}
                                                    </div>
                                                    {namaPasti && Number(detail.qc.perluPasti) > 0 && (
                                                        <MessageStrip tone="warn" title={`${detail.qc.perluPasti} temuan nama atau kode perlu dipastikan.`}>
                                                            Baca satu per satu di bawah. Yang salah diperbaiki lewat tombol Ubah di Form Fix. Bila sisanya memang benar, pastikan di sini. Konfirmasi {namaPasti.count} dari 3.{" "}
                                                            <Button variant="secondary" disabled={namaPasti.complete} busy={busy === "confirm_nama"} onClick={() => void catatKonfirmasi("nama")}>{namaPasti.complete ? "Sudah dipastikan" : `Nama dan kodenya sudah benar, tahap ${Math.min(3, namaPasti.count + 1)} dari 3`}</Button>
                                                        </MessageStrip>
                                                    )}
                                                    {detail.qc.gramasiNearDup > 0 && (
                                                        <MessageStrip tone="warn" title="Gramasi mirip perlu dikonfirmasi.">
                                                            {detail.qc.gramasiNearDup} pasangan item bernama sama, gramasinya beda kurang dari 30% (mis. 850 vs 825 GR). Mungkin ukurannya berubah, bukan barang baru. Konfirmasi berlaku untuk seluruh revisi. Konfirmasi {gramasi?.count || 0} dari 3.{" "}
                                                            <Button variant="secondary" disabled={Boolean(gramasi?.complete)} busy={busy === "confirm_gramasi"} onClick={() => void catatKonfirmasi("gramasi")}>{gramasi?.complete ? "Konfirmasi selesai" : `Terapkan ke seluruh revisi, tahap ${Math.min(3, (gramasi?.count || 0) + 1)} dari 3`}</Button>
                                                        </MessageStrip>
                                                    )}
                                                    {detail.qc.over50 > 0 && (
                                                        <MessageStrip tone="warn" title={`Batas ${NAMA_WIN_MAX} karakter hanya untuk ditinjau, bukan pemotongan otomatis.`}>
                                                            {detail.qc.over50} item lebih dari {NAMA_WIN_MAX} karakter. Konfirmasi berlaku untuk seluruh revisi, bukan per item. Konfirmasi {len50?.count || 0} dari 3.{" "}
                                                            <Button variant="secondary" disabled={Boolean(len50?.complete)} busy={busy === "confirm_len50"} onClick={() => void catatKonfirmasi("len50")}>{len50?.complete ? "Konfirmasi selesai" : `Terapkan ke seluruh revisi, tahap ${Math.min(3, (len50?.count || 0) + 1)} dari 3`}</Button>
                                                        </MessageStrip>
                                                    )}
                                                </div>
                                                {detail.qc.issues.length === 0 ? <div className="fi-sect-in"><MessageStrip tone="pos" title="Tidak ada temuan." /></div> : (
                                                    <div className="fi-tablescroll" tabIndex={0} role="group" aria-label="Temuan" style={GULIR_TABEL}>
                                                        <table className="fi-table">
                                                            <caption className="sr-only">Temuan</caption>
                                                            <thead><tr><th scope="col">Tingkat</th><th scope="col" className="fi-end">Baris</th><th scope="col">Penjelasan</th></tr></thead>
                                                            <tbody>{detail.qc.issues.map((issue, index) => (
                                                                <tr key={`${issue.code}-${index}`}>
                                                                    <td><span title={issue.code}><StatusBadge tone={nadaTemuan[issue.severity].tone}>{nadaTemuan[issue.severity].label}</StatusBadge></span></td>
                                                                    <td className="fi-end">{issue.row || ""}</td>
                                                                    <td style={{ whiteSpace: "normal" }}>{issue.message}</td>
                                                                </tr>
                                                            ))}</tbody>
                                                        </table>
                                                    </div>
                                                )}
                                            </Section>
                                        )}
                                    </>
                                )}
                        </div>
                    </div>
                )}

                <ConfirmDialog open={dialog === "adaptasi"} onClose={() => setDialog(null)} tag="Sesuaikan" tone="negative" title="Sesuaikan semua master lama?" confirmLabel="Sesuaikan semua master"
                    facts={[["Berlaku untuk", `${masters.length} master`], ["Akibat", "Banyak berkas master ditulis ulang sekaligus"], ["Hasil", "Jumlah file yang disesuaikan, tetap, dan gagal ditampilkan sesudahnya"]]}
                    factsAlign="start" onConfirm={adaptLegacy} />
                <ConfirmDialog open={dialog === "finalisasi" && Boolean(detail)} onClose={() => setDialog(null)} tag="Finalisasi" title={`Finalisasi master ${detail?.principleName ?? ""}?`} confirmLabel="Finalisasi master"
                    facts={detail ? [["Master", `${detail.principleCode} · ${detail.principleName}`], ["Item", `${detail.formRows.length}`], ["Temuan", `${detail.qc.errors} kesalahan, ${detail.qc.warnings} peringatan`], ["Akibat", "Status master menjadi Siap. Barangnya belum ditulis ke Accurate."]] : []}
                    factsAlign="start" onConfirm={finalize} />
                <ConfirmDialog open={dialog === "kamus" && Boolean(detail)} onClose={() => setDialog(null)} tag="Kamus Kode" title="Simpan Kamus Kode?" confirmLabel="Simpan kamus"
                    facts={detail ? [["Master", `${detail.principleCode} · ${detail.principleName}`], ["Jumlah kode", `${codebookDraft.length}`], ["Awalan nama", awalanDraft.trim() || "Kosong"], ["Akibat", "Form Fix dihitung ulang dari kamus ini"], ["Persetujuan", `Persetujuan nama lebih dari ${NAMA_WIN_MAX} karakter yang sudah dicatat dibatalkan`]] : []}
                    factsAlign="start" onConfirm={saveCodebook} />
                <ConfirmDialog open={dialog === "barang" && Boolean(barang && barisBarang)} onClose={() => setDialog(null)} tag="Master Barang" title={`Ubah baris ${barang?.no ?? ""}`} confirmLabel="Simpan perubahan"
                    facts={barisBarang ? [["Nama principal", String(barisBarang.namaBarangPrinciple)], ["Kode sekarang", String(barisBarang.kodeBarangWin2)], ["Nama sekarang", String(barisBarang.namaWin)]] : []}
                    factsAlign="start" confirmDisabled={barangBerubah ? undefined : "Belum ada yang diubah"} onConfirm={ubahBarang}>
                    {barang && <IsianBarang isi={barang.isi} ubah={(isi) => setBarang({ ...barang, isi })} buang={() => setDialog("buang")} />}
                </ConfirmDialog>
                <ConfirmDialog open={dialog === "buang" && Boolean(barang && barisBarang)} onClose={() => setDialog(null)} tag="Master Barang" tone="negative" title={`Buang baris ${barang?.no ?? ""}?`} confirmLabel="Buang barang"
                    facts={barisBarang ? [["Barang", `${barisBarang.kodeBarangWin2} ${barisBarang.namaWin}`], ["Akibat", "Barang hilang dari Form Fix. Berkas sumbernya tetap tersimpan."]] : []}
                    factsAlign="start" onConfirm={buangBarang} />
            </div>
        </FioriScope>
    );
}

/** Barang baru: cukup tiga isian per barang, atau tempel tiga kolomnya sekaligus dari Excel. */
function BarangBaru({ baris, ubah, galat, sibuk, tertahan, kirim }: { baris: BarisBaru[]; ubah: (baris: BarisBaru[]) => void; galat: string | null; sibuk: boolean; tertahan?: string; kirim: () => void }) {
    const tempel = (event: ClipboardEvent, no: number, kolom: number) => {
        const teks = event.clipboardData.getData("text/plain").replace(/[\r\n]+$/, "");
        if (!/[\t\n]/.test(teks)) return; // satu isian: tempel biasa
        event.preventDefault();
        const isi = teks.split(/\r?\n/).map((x) => x.split("\t").map((v) => v.replace(/^"|"$/g, "").trim())).filter((x) => x.some(Boolean)), jadi = [...baris];
        isi.forEach((x, i) => { const y = { ...(jadi[no + i] ?? BARIS_KOSONG) }; x.forEach((v, k) => { const key = ISIAN_BARU[kolom + k]?.[0]; if (key) y[key] = v; }); jadi[no + i] = y; });
        ubah(jadi);
    };
    const lebih = baris.length > MAKS_BARANG;
    return (
        <Section title="Tambah barang baru" subtitle="SuPer AI membagi nama barangnya, lalu sistem memberi kode yang belum terpakai">
            <div className="fi-sect-in">
                {galat && <MessageStrip tone="neg" title={galat} />}
                <p className="fi-small fi-muted" style={{ margin: 0 }}>Isi satu per satu, atau salin ketiga kolomnya dari Excel lalu tempel di isian pertama. Paling banyak {MAKS_BARANG} barang sekali tambah.</p>
                <div className="grid gap-4 md:gap-2" style={{ maxHeight: "60vh", overflowY: "auto", padding: 2 }}>
                    {baris.map((x, no) => (
                        <div key={no} role="group" aria-label={`Barang ${no + 1}`} className={`grid items-end gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,5fr)_auto] ${no ? "md:[&_.fi-label]:sr-only" : ""}`}>
                            {ISIAN_BARU.map(([key, label], kolom) => (
                                <FormField key={key} label={label} required={key === "namaBarang"}>
                                    {(a11y) => <input {...a11y} className="fi-input" value={x[key]} disabled={sibuk} inputMode={key === "barcode" ? "numeric" : undefined} maxLength={key === "namaBarang" ? 160 : 40} autoComplete="off"
                                        onPaste={(event) => tempel(event, no, kolom)} onChange={(event) => ubah(baris.map((y, i) => (i === no ? { ...y, [key]: event.target.value } : y)))} />}
                                </FormField>
                            ))}
                            <Button variant="tertiary" disabled={sibuk || baris.length === 1} aria-label={`Hapus barang ${no + 1}`} onClick={() => ubah(baris.filter((_, i) => i !== no))}>Hapus</Button>
                        </div>
                    ))}
                </div>
                <div className="fi-btnrow">
                    <Button variant="primary" icon={<PackagePlus className="fi-icon" aria-hidden />} busy={sibuk} disabled={Boolean(tertahan) || lebih} disabledReason={lebih ? `Paling banyak ${MAKS_BARANG} barang. Sekarang ${baris.length}.` : tertahan} onClick={kirim}>Buat kode dan nama</Button>
                    <Button disabled={sibuk || baris.length >= MAKS_BARANG} onClick={() => ubah([...baris, BARIS_KOSONG])}>Tambah baris</Button>
                    <span role="status" className="fi-small fi-muted">{sibuk ? "SuPer AI sedang membagi nama barangnya. Biasanya beberapa detik, paling lama sekitar dua menit untuk 60 barang." : lebih ? `${baris.length} barang, paling banyak ${MAKS_BARANG}.` : ""}</span>
                </div>
            </div>
        </Section>
    );
}

/** Hasil penambahan terakhir: bagian-bagian nama, kode, dan nama jadinya, bersama hal yang masih harus dipastikan orang. */
function HasilBaru({ detail, dari, sibuk, ubah }: { detail: MasterDetail; dari: number; sibuk: boolean; ubah: (no: number) => void }) {
    type Baris = Record<string, string | number>;
    const teks = (r: Baris, ...key: string[]) => key.map((k) => String(r[k] ?? "")).filter(Boolean).join(" ");
    const bagian = (r: Baris) => ([["Merek", teks(r, "namaKlp")], ["Jenis", teks(r, "namaSubKlp", "namaSubKlp2")], ["Varian", teks(r, "namaAroma")], ["Ukuran", teks(r, "namaGramasi")], ["Isi", teks(r, "isiCtn")], ["Kemasan", teks(r, "namaKemasan")], ["Promo", teks(r, "namaPromo")]] as const).filter(([, v]) => v);
    const temuan = (r: Baris) => { const x = detail.qc.issues.filter((i) => i.row === r.no); return x.length ? <ul className="fi-small" style={{ margin: 0, paddingLeft: "1.1em", listStyle: "disc" }}>{x.map((i, n) => <li key={n}>{i.message}</li>)}</ul> : <span className="fi-small fi-muted">Tidak ada</span>; };
    const tombol = (r: Baris) => <Button variant="tertiary" disabled={sibuk} aria-label={`Ubah baris ${r.no}`} onClick={() => ubah(Number(r.no))}>Ubah</Button>;
    const rows = detail.formRows.slice(dari);
    return (
        <ResponsiveTable<Baris> title="Hasil barang baru" count={rows.length} rows={rows} rowKey={(r) => String(r.no)} empty={{ title: "Belum ada barang baru" }}
            columns={[
                { key: "nama", header: "Nama Barang", cell: (r) => <><b>{teks(r, "namaWin")}</b><br /><span className="fi-mono fi-small">{teks(r, "kodeBarangWin2")}</span></> },
                { key: "bagian", header: "Pembagian", cell: (r) => <dl className="fi-small" style={{ margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", columnGap: 8 }}>{bagian(r).map(([k, v]) => <Fragment key={k}><dt className="fi-muted">{k}</dt><dd style={{ margin: 0 }}>{v}</dd></Fragment>)}</dl> },
                { key: "temuan", header: "Perlu dipastikan", cell: temuan }, { key: "aksi", header: "Tindakan", cell: tombol },
            ]}
            mobileItem={(r) => (
                <div className="grid gap-1 px-4 py-3">
                    <b>{teks(r, "namaWin")}</b><span className="fi-mono fi-small">{teks(r, "kodeBarangWin2")}</span>
                    <span className="fi-small fi-muted">{bagian(r).map((x) => x.join(" ")).join(", ")}</span>
                    {temuan(r)}<div>{tombol(r)}</div>
                </div>
            )} />
    );
}

/** Isian satu barang. Kode dan nama barang dihitung ulang sesudah disimpan, jadi keduanya tidak diketik di sini. */
function IsianBarang({ isi, ubah, buang }: { isi: IsiBarang; ubah: (isi: IsiBarang) => void; buang: () => void }) {
    return (
        <div className="grid gap-3">
            <div className="fi-formgrid">
                {BAGIAN.map(([key, label]) => (
                    <FormField key={key} label={label} help={key === "revisi" ? "Satu huruf di ujung kode, misalnya B. Biasanya kosong." : key === "gramasi" ? "Misalnya 7 ML." : undefined}>
                        {(a11y) => <input {...a11y} className="fi-input" value={isi[key]} maxLength={key === "revisi" ? 1 : 80} inputMode={key === "isiCtn" ? "numeric" : undefined} onChange={(event) => ubah({ ...isi, [key]: event.target.value.toUpperCase() })} />}
                    </FormField>
                ))}
            </div>
            <div><Button variant="tertiary" onClick={buang}>Buang barang ini</Button></div>
        </div>
    );
}
