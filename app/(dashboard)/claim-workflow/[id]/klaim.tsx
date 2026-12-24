/*
 * Tujuan: Tipe respons dan helper murni Object Page Claim Workflow (dipisah dari ClaimDetail.tsx supaya berkas komponen ringkas).
 * Caller: app/(dashboard)/claim-workflow/[id]/ClaimDetail.tsx.
 * Dependensi: lib/claim-workflow-ui, lib/claim-workflow/tax, lib/promo-ui (rupiah), lib/tampil, components/fiori/{core,interactive}.
 * Main Functions: kirimJson, kirimPasti, tanpa, isiItem, persenTeks, judulBerkas, aktif, FormItemPonsel, AlurDokumen, PajakBerkas, DialogBerkas.
 * Side Effects: kirimJson dan kirimPasti melakukan fetch tulis (dipanggil komponen klien); sisanya pure.
 */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button, MessageStrip } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { DOKUMEN, hitungBaris, labelLingkup, teksBeda, type AksiBerkas, type SyaratBerkas } from "@/lib/claim-workflow-ui";
import { bedaIsi, type IsiTax, type KejadianTax } from "@/lib/claim-workflow/tax";
import { rupiah } from "@/lib/promo-ui";
import { witaToday } from "@/lib/beranda";
import { KOSONG, sebabHttp, tanggalWita, waktuWita } from "@/lib/tampil";

export type Workflow = {
    id: string; claimWorkflowNo: string; offBatchId: string; offNoPengajuan?: string | null; principleCode: string; principleName: string; status: string;
    totalDpp: number; totalPpn: number; totalPph: number; totalClaim: number; totalPaid: number; remainingAmount: number;
    submittedToPrincipalAt?: string | null; noClaim?: string | null;
    closedAt?: string | null; closedBy?: string | null; closeNote?: string | null; createdAt: string;
};
export type WorkflowItem = {
    id: string; noSurat?: string | null; jenisPromosi?: string | null; periode?: string | null; outlet?: string | null;
    dpp: number; ppnRate: number; ppnAmount: number; pphRate: number; pphAmount: number; nilaiKlaim: number; status: string; note?: string | null;
    claimSubmissionId?: string | null; updatedAt?: string | null;
};
/** Berkas (satu No Claim) dengan tahap Tax-nya; `isi` = isi sekarang, `riwayat` = kejadian Tax berkas ini urut waktu. */
export type Submission = SyaratBerkas & {
    id: string; noClaim?: string | null; scope: string; scopeLabel?: string | null;
    totalDpp: number; totalPpn: number; totalPph: number; totalClaim: number; totalPaid: number; remainingAmount: number; itemCount?: number;
    sidik: string; isi: IsiTax; riwayat: KejadianTax[];
    claimLetterPdfPath?: string | null; claimLetterGeneratedAt?: string | null; summaryPdfPath?: string | null; summaryGeneratedAt?: string | null;
    receiptPdfPath?: string | null; receiptGeneratedAt?: string | null;
};
export type AuditRow = { id: string; actorName?: string | null; actorRole?: string | null; action: string; note?: string | null; fromStatus?: string | null; toStatus?: string | null; metadata?: unknown; createdAt: string };
export type Payment = {
    id: string; claimSubmissionId?: string | null; paymentDate: string; paymentAmount: number; paymentType?: string | null; paymentNote?: string | null;
    voidedAt?: string | null; voidReason?: string | null; createdAt: string;
};
export type PaymentSummary = { totalClaim: number; totalPaid: number; remainingAmount: number; paymentStatus: string; activePaymentCount: number; voidedPaymentCount: number };
export type DetailResult = {
    ok?: boolean; error?: string; workflow?: Workflow; items?: WorkflowItem[]; payments?: Payment[]; paymentSummary?: PaymentSummary;
    submissions?: Submission[]; noClaimList?: string[];
    canEditItems?: boolean; isReadOnly?: boolean; canGenerateDocuments?: boolean;
    canAssignNoClaim?: boolean; canGenerateNoClaim?: boolean; noClaimGateReason?: string | null; offFinanceStatus?: string | null;
    offPaymentSummary?: { totalNominal: number; totalPaid: number; isFullyPaid: boolean } | null;
    canRecordPayment?: boolean; canVoidPayment?: boolean; canClose?: boolean; closeBlockers?: string[];
};
export type DrafItem = { dpp?: string; ppnRate?: string; pphRate?: string; note?: string };
export type DrafNc = { noClaim?: string; urut?: string; bulan?: string };
export type Dlg = AksiBerkas | "bayar" | "void" | "tutup" | "gabung" | "pindah" | null;
export type Bagian = "atas" | "item" | "noclaim" | "bayar" | "tutup";
export type Jawab = { ok?: boolean; error?: string; code?: string; currentUpdatedAt?: string | null; statusChanged?: boolean; workflow?: { status?: string }; dibuat?: string[]; tertahan?: Array<{ submissionId: string; alasan: string }> };
export type Fakta = Array<[string, ReactNode]>;

export async function kirimJson(url: string, method: string, body: unknown) {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => { throw new Error(sebabHttp(0)); });
    const data = (await res.json().catch(() => ({}))) as Jawab;
    return { res, data };
}
/**
 * Kirim yang tidak boleh diulang begitu saja (uang). null = BELUM PASTI: koneksi putus, server 5xx, atau jawaban terpotong, jadi bisa
 * sudah tersimpan. Tolakan server (4xx) dilempar sebagai Error dengan kalimatnya.
 */
export async function kirimPasti(url: string, body: unknown): Promise<{ data: Jawab } | null> {
    const hasil = await kirimJson(url, "POST", body).catch(() => null);
    if (!hasil || hasil.res.status >= 500 || (hasil.res.ok && !hasil.data.ok)) return null;
    if (!hasil.res.ok) throw new Error(hasil.data.error || sebabHttp(hasil.res.status));
    return { data: hasil.data };
}
export function tanpa<T>(rec: Record<string, T>, key: string) { const n = { ...rec }; delete n[key]; return n; }
/** Nilai baris yang sedang diubah: draf menimpa nilai server per isian (isian lain tetap nilai server). */
export const isiItem = (it: WorkflowItem, d: DrafItem = {}) => ({
    dpp: d.dpp ?? String(it.dpp), ppnRate: d.ppnRate ?? String(it.ppnRate), pphRate: d.pphRate ?? String(it.pphRate), note: d.note ?? (it.note || ""),
});
export const persenTeks = (v: number | string) => `${String(v).replace(".", ",")}%`;
export const judulBerkas = (s: Submission) => s.scopeLabel?.trim() || labelLingkup(s.scope);
export const aktif = (s: Submission) => Number(s.totalClaim || 0) > 0 || (s.itemCount ?? 0) > 0;

type FormItemProps = {
    it: WorkflowItem; v: ReturnType<typeof isiItem>; galat?: string; busy: boolean; berubah: boolean;
    onChange: (patch: DrafItem) => void; onSave: () => void; onCancel: () => void;
};

/** Formulir ubah pajak satu item di ponsel (tabel diganti daftar di bawah 600 px). */
export function FormItemPonsel({ it, v, galat, busy, berubah, onChange, onSave, onCancel }: FormItemProps) {
    const h = hitungBaris(v);
    return (
        <div className="fi-sect-in">
            <span><b className="fi-mono">{it.noSurat || KOSONG}</b> <span className="fi-small fi-subtle">{it.outlet}</span></span>
            <div className="fi-formgrid">
                <FormField label="DPP">{(a) => <input {...a} className="fi-input" type="number" min="0" step="any" inputMode="decimal" value={v.dpp} onChange={(e) => onChange({ dpp: e.target.value })} />}</FormField>
                <FormField label="PPN %">{(a) => <input {...a} className="fi-input" type="number" min="0" max="100" step="any" inputMode="decimal" value={v.ppnRate} onChange={(e) => onChange({ ppnRate: e.target.value })} />}</FormField>
                <FormField label="PPh %">{(a) => <input {...a} className="fi-input" type="number" min="0" max="100" step="any" inputMode="decimal" value={v.pphRate} onChange={(e) => onChange({ pphRate: e.target.value })} />}</FormField>
                <FormField label="Catatan">{(a) => <input {...a} className="fi-input" value={v.note} onChange={(e) => onChange({ note: e.target.value })} />}</FormField>
            </div>
            <p className="fi-small">Nilai klaim <b>{rupiah(h.nilaiKlaim)}</b> · PPN {rupiah(h.ppnAmount)} · PPh {rupiah(h.pphAmount)}</p>
            {galat && <p className="fi-msg" role="alert">{galat}</p>}
            <div className="fi-btnrow">
                <Button busy={busy} disabled={!berubah} disabledReason="Belum ada perubahan" onClick={onSave}>Simpan</Button>
                <Button variant="tertiary" onClick={onCancel}>Batal</Button>
            </div>
        </div>
    );
}

/** OFF Program Control → klaim → No Claim → pembayaran; simpul yang belum ada bergaris putus. */
export function AlurDokumen({ off, no, noClaims, jumlahBayar, dibayar }: { off?: string | null; no: string; noClaims: string[]; jumlahBayar: number; dibayar: number }) {
    return (
        <div className="fi-dflow" role="list" aria-label="Alur dokumen">
            <Link role="listitem" className="fi-dnode" href="/off-program-control?tab=claim&claimView=after-finance"><b>{off || "OFF"}</b><span>OFF Program Control</span></Link>
            <ArrowRight className="fi-icon" aria-hidden />
            <span role="listitem" className="fi-dnode"><b className="fi-mono">{no}</b><span>Claim Workflow</span></span>
            <ArrowRight className="fi-icon" aria-hidden />
            <span role="listitem" className="fi-dnode" data-off={noClaims.length === 0}><b className={noClaims.length ? "fi-mono" : undefined}>{noClaims.length ? noClaims.join(", ") : "No Claim"}</b><span>{noClaims.length ? "Berkas ke principal" : "belum"}</span></span>
            <ArrowRight className="fi-icon" aria-hidden />
            <span role="listitem" className="fi-dnode" data-off={jumlahBayar === 0}><b>Pembayaran</b><span>{jumlahBayar ? `${jumlahBayar} tercatat · ${rupiah(dibayar)}` : "belum"}</span></span>
        </div>
    );
}

const KEJADIAN: Record<KejadianTax["jenis"], string> = { kirim: "Dikirim ke Tax", setujui: "Disetujui Tax", kembalikan: "Dikembalikan Tax" };

/** Pajak satu berkas: nilai, catatan Tax terakhir, dan riwayat versi dengan perubahan antar versinya. */
export function PajakBerkas({ s }: { s: Submission }) {
    if (s.tahap === "tidak_perlu") return null;
    const kiriman = s.riwayat.filter((k) => k.jenis === "kirim" && k.isi), akhir = s.riwayat.at(-1);
    const beda = (isi: IsiTax, lama?: IsiTax | null) => (lama ? bedaIsi(lama, isi).map(teksBeda) : []);
    const sejakKirim = s.tahap === "berubah" || s.tahap === "dikembalikan" ? beda(s.isi, kiriman.at(-1)?.isi) : [];
    return (
        <>
            <p className="fi-small">DPP {rupiah(s.totalDpp)} · PPN {rupiah(s.totalPpn)} · PPh {rupiah(s.totalPph)}</p>
            {s.tahap === "dikembalikan" && akhir?.catatan && <MessageStrip tone="warn" title="Catatan Tax:">{akhir.catatan}</MessageStrip>}
            {s.riwayat.length > 0 && (
                <details open={s.tahap === "berubah" || (s.tahap === "menunggu" && kiriman.length > 1)}>
                    <summary className="fi-small">Riwayat Tax ({kiriman.length} versi)</summary>
                    <ul className="fi-hist" aria-label="Riwayat Tax">
                        {sejakKirim.length > 0 && <li><time>Sekarang</time><span>Berubah sejak versi {kiriman.at(-1)!.versi}</span>{sejakKirim.map((t) => <span key={t} className="fi-chg">{t}</span>)}</li>}
                        {[...s.riwayat].reverse().map((k) => {
                            const lama = kiriman[kiriman.findIndex((x) => x.versi === k.versi) - 1];
                            const ubah = k.jenis === "kirim" && k.isi && lama ? beda(k.isi, lama.isi) : [];
                            return (
                                <li key={`${k.versi}-${k.jenis}`}>
                                    <time dateTime={String(k.pada)}>{waktuWita(k.pada)}</time>
                                    <span>Versi {k.versi} · {KEJADIAN[k.jenis]} oleh <b>{k.olehNama || KOSONG}</b></span>
                                    {k.catatan && <span className="fi-chg">{k.catatan}</span>}
                                    {ubah.map((t) => <span key={t} className="fi-chg">{t}</span>)}
                                    {k.jenis === "kirim" && lama && ubah.length === 0 && <span className="fi-chg">Isi sama dengan versi {lama.versi}</span>}
                                </li>
                            );
                        })}
                    </ul>
                </details>
            )}
        </>
    );
}

type TeksAksi = {
    judul: (sebut: string) => string; tag: string; tombol: string; tone?: "negative"; alasan?: { label: string; placeholder: string };
    isi?: string; fakta: (b: Submission[]) => Fakta;
};
const jumlah = (b: Submission[], k: "totalDpp" | "totalPpn" | "totalPph" | "totalClaim") => rupiah(b.reduce((n, s) => n + Number(s[k] || 0), 0));
const noClaims = (b: Submission[]) => b.map((s) => s.noClaim).filter(Boolean).join(", ") || KOSONG;
const pajak = (b: Submission[]): Fakta => [["No Claim", noClaims(b)], ["DPP", jumlah(b, "totalDpp")], ["PPN", jumlah(b, "totalPpn")], ["PPh", jumlah(b, "totalPph")], ["Nilai klaim", jumlah(b, "totalClaim")]];
const jumlahPdf = (b: Submission[]) => b.reduce((n, s) => n + DOKUMEN.filter((d) => s[d.path]).length, 0);

export const TEKS_AKSI: Record<AksiBerkas, TeksAksi> = {
    kirim_tax: { judul: (s) => `Kirim ${s} ke Tax?`, tag: "Pemeriksaan Tax", tombol: "Kirim ke Tax", fakta: pajak,
        isi: "Dokumen bisa dibuat setelah Tax menyetujui. Mengubah pajak atau isi berkas sesudah ini berarti mengirim ulang." },
    setujui_tax: { judul: (s) => `Setujui PPN dan PPh ${s}?`, tag: "Pemeriksaan Tax", tombol: "Setujui pajak", fakta: pajak,
        isi: "Persetujuan berlaku untuk nilai yang Anda lihat sekarang. Bila isinya berubah, berkas kembali terkunci dan harus dikirim ulang." },
    kembalikan_tax: { judul: (s) => `Kembalikan ${s} ke Claim?`, tag: "Catatan wajib", tombol: "Kembalikan ke Claim", tone: "negative", fakta: pajak,
        alasan: { label: "Yang harus diperbaiki", placeholder: "Mis. PPh item 2 seharusnya 2%, bukan 1,5%." } },
    siap: { judul: (s) => `Tandai ${s} siap dikirim?`, tag: "Tahap", tombol: "Tandai siap dikirim",
        isi: "Setelah ditandai, item, pajak, dan No Claim berkas itu tidak bisa diubah kecuali dikembalikan ke draf.",
        fakta: (b) => [["No Claim", noClaims(b)], ["Total klaim", jumlah(b, "totalClaim")], ["Dokumen", `${jumlahPdf(b)} PDF`]] },
    draf: { judul: (s) => `Kembalikan ${s} ke draf?`, tag: "Alasan wajib", tombol: "Kembalikan ke draf", tone: "negative",
        alasan: { label: "Alasan", placeholder: "Mis. PPN item 3 salah tarif; principal minta dipisah." },
        fakta: (b) => [["Status", "Siap dikirim → Draf"], ["Dokumen dihapus", `${jumlahPdf(b)} PDF; buat ulang setelah perbaikan`], ["Setelah ini", "Item, pajak, dan No Claim bisa diubah lagi"]] },
    kirim: { judul: (s) => `Kirim ${s} ke principal?`, tag: "Tahap", tombol: "Kirim ke principal",
        isi: "Setelah dikirim, item dan pajak terkunci. Belum ada jalan revisi atau batal sesudahnya.",
        fakta: (b) => [["No Claim", noClaims(b)], ["Total klaim", jumlah(b, "totalClaim")], ["Dokumen", `${jumlahPdf(b)} PDF`], ["Tanggal kirim", `${tanggalWita(witaToday())} (umur tagihan dihitung dari sini)`]] },
};

type DialogBerkasProps = {
    aksi: AksiBerkas; no: string; banyak: boolean; bisa: Submission[]; tahan: Array<{ b: Submission; alasan: string }>;
    onClose: () => void; onKirim: (berkas: Submission[], alasan: string) => Promise<void>;
};
/** Satu dialog untuk semua aksi per berkas: pilih yang ikut, lihat yang tertinggal beserta alasannya. Dipasang ulang tiap dibuka (key = aksi). */
export function DialogBerkas({ aksi, no, banyak, bisa, tahan, onClose, onKirim }: DialogBerkasProps) {
    const t = TEKS_AKSI[aksi];
    // Aksi mundur (menghapus dokumen atau menolak) tidak mencentang semua berkas sendiri.
    const [pilih, setPilih] = useState(() => new Set(t.tone === "negative" && bisa.length > 1 ? [] : bisa.map((s) => s.id)));
    const ikut = bisa.filter((s) => pilih.has(s.id));
    const sebut = !banyak ? no : !ikut.length ? "berkas" : ikut.length === 1 ? `berkas ${ikut[0].noClaim || judulBerkas(ikut[0])}` : `${ikut.length} berkas`;
    return (
        <ConfirmDialog open onClose={onClose} title={t.judul(sebut)} tag={t.tag} tone={t.tone} confirmLabel={t.tombol} reason={t.alasan} description={t.isi} factsAlign="start"
            confirmDisabled={ikut.length ? undefined : "Pilih berkas dulu"} facts={ikut.length ? t.fakta(ikut) : undefined} onConfirm={(alasan) => onKirim(ikut, alasan)}>
            {banyak && (
                <div role="group" aria-label="Berkas yang ikut" className="fi-chipgrid">
                    {bisa.map((s) => (
                        <label key={s.id} className="fi-check">
                            <input type="checkbox" checked={pilih.has(s.id)} onChange={() => setPilih((p) => { const n = new Set(p); if (!n.delete(s.id)) n.add(s.id); return n; })} />
                            <span><span className="fi-mono">{s.noClaim || judulBerkas(s)}</span> · {rupiah(s.totalClaim)}</span>
                        </label>
                    ))}
                </div>
            )}
            {tahan.length > 0 && (
                <div>
                    <b className="fi-small">Tertinggal</b>
                    <ul className="fi-small fi-muted fi-titik">{tahan.map(({ b, alasan }) => <li key={b.id}>{b.noClaim || judulBerkas(b)} {alasan}</li>)}</ul>
                </div>
            )}
        </ConfirmDialog>
    );
}
