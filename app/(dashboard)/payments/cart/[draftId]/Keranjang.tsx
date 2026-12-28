/*
 * Tujuan: Wizard keranjang pengajuan (Fiori S6a, it08): langkah 2 Tinjau (rute, nomor SPPD berikutnya, tanggal bayar Finance WITA,
 *   potongan/jenis/keterangan per principal, rekening tiap principal dicek SEBELUM Ajukan, pendamping 1-klik, pratinjau surat SPPD A4)
 *   dan langkah 3 Diajukan (berkas + Unduh Word SPPD + alur dokumen). TRF dengan rekening kosong = Ajukan dikunci (server juga menolak);
 *   DF dengan rekening kosong = wajib dicentang sadar di dialog. Jenis VA: No. VA diisi per invoice (tujuan transfer di SPPD = VA,
 *   satu blok per nomor VA sebesar jumlah invoicenya, tanpa potongan); principal bertanda "VA PER TRANSAKSI" di master (Forisa MT) wajib jenis VA.
 *   Pengganti cart/[draftId]/page.tsx lama (toast, parseIdr longgar, tanggal UTC).
 * Caller: app/(dashboard)/payments/cart/[draftId]/page.tsx (props draftId, permKeys).
 * Dependensi: ../../bersama (baca, tulis, unduhUrl, Pendamping, LembarSppd), components/fiori/*, components/ui/Dialog, lib/payments-ui,
 *   lib/payments-supervisor, lib/promo-ui, lib/tampil (KOSONG), next/link.
 * Main Functions: Keranjang (default), ajukan.
 * Side Effects: GET /payments/cart-info, /api/bank-data/lookup per principal (rute Bank Panin, izin sppd.view), /payments/sppd/settings
 *   (nomor berikutnya), /payments/submissions/{id} sesudah Ajukan (nilai bayar tercatat); POST /payments/cart/submit (payments.edit) — menerbitkan nomor SPPD, berkas invoice/SPPD, status Belum Transfer.
 *
 * Kenapa dikunci setelah jawaban tidak pasti: cart/submit bisa >180 dtk (membuat Excel + DOCX). Putus/timeout/≥502 = mungkin sudah
 * diajukan. Halaman memuat ulang draf: 404 = draf sudah terpakai (pengajuan dibuat; JANGAN ajukan lagi); masih ada = server menolak
 * pengajuan ganda (AM-013), jadi tombol dibuka lagi setelah draf terbaca ulang.
 */
"use client";

import { useCallback, useId, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Download, FileText, Send, X } from "lucide-react";
import Dialog from "@/components/ui/Dialog";
import {
    Button, EmptyState, ErrorState, Flow, FooterToolbar, KeyValues, MessageStrip, ObjectPageHeader, Section, Skeleton, StatusBadge, type FlowStep,
} from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard, type Load } from "@/components/fiori/interactive";
import { angka, angkaJawaban, hariIniWita, izinPembayaran, tanggalTampil } from "@/lib/payments-ui";
import { saranKeranjang, suratSppd, type Aksi, type RekeningPrincipal } from "@/lib/payments-supervisor";
import { AKUN_POTONGAN } from "@/lib/finance-ui";
import { rupiah } from "@/lib/promo-ui";
import { BELUM_PASTI, LembarSppd, Pendamping, baca, tulis, unduhUrl } from "../../bersama";
import { KOSONG } from "@/lib/tampil";

type Item = {
    no?: number | string; group_key: string; principle: string; tipe_pengajuan: string; total: number; invoice_concat?: string;
    potongan?: number; nilai_pembayaran?: number; jenis_pembayaran?: string; keterangan?: string;
    /** Selisih WIN − invoice rekaman kelompok ini (cart-info); negatif = WIN lebih kecil (retur/potongan). */
    gap_nilai?: number;
    /** Rekaman kelompok ini (urutan draf) — No. VA per invoice untuk jenis VA. */
    rekaman?: RekamanKeranjang[];
};
type RekamanKeranjang = { record_id: string; no_lpb: string; invoice_no: string; nilai_invoice: number; nomor_va: string };
type Cart = { items: Item[]; method: string; method_label: string; target_payment_date: string };
/** Potongan LPB diisi per jenis karena menjadi diskon pelunasan Accurate berakun (klaim 110507 / pembelian 710005); owner 15 Des 2026:
 *  keduanya boleh terisi sekaligus. CBD/NON_LPB tidak dilunasi otomatis: satu `potongan` tanpa jenis. */
type Isi = { potongan: string; klaim: string; pembelian: string; jenis: string; keterangan: string };
type Rekening = { status: string; data: { principle: string; bank: string; rekening: string; penerima: string; has_rekening: boolean; va_per_transaksi?: boolean } | null };
type Berkas = { label: string; url: string };
type Nomor = { preview: string; terakhir: number; jaminan: string; jatuhTempo: number; perHalaman: number };

const JENIS = [["TRF", "TRF: transfer"], ["DF", "DF: Distributor Financing (DIFI)"], ["VA", "VA: virtual account"]] as const;
const JENIS_POTONGAN = [["klaim", "Potongan klaim"], ["pembelian", "Potongan pembelian"]] as const;
const isiAwal = (it: Item): Isi => ({ potongan: it.potongan ? String(it.potongan) : "", klaim: "", pembelian: "", jenis: it.jenis_pembayaran ?? "", keterangan: it.keterangan ?? "" });
const berjenis = (it: { tipe_pengajuan?: string }) => (it.tipe_pengajuan ?? "LPB") === "LPB";
const sen = (x: number) => Math.round(x * 100) / 100;
/** Jumlah potongan satu kelompok (NaN bila ada isian yang bukan angka). */
const jumlahPotongan = (it: Item, v: Isi) => (berjenis(it) ? sen(angka(v.klaim) + angka(v.pembelian)) : angka(v.potongan));

function galatPotongan(v: string, total: number): string | undefined {
    const n = angka(v);
    if (Number.isNaN(n)) return `“${v}” bukan angka rupiah.`;
    if (n < 0) return "Potongan tidak boleh minus.";
    if (n > total) return "Potongan melebihi nilai invoice.";
    return undefined;
}

export default function Keranjang({ draftId, permKeys }: { draftId: string; permKeys: string[] }) {
    const izin = izinPembayaran(permKeys);
    const [cart, muatCart] = useLoad(useCallback(() => baca(`/payments/cart-info?draft=${encodeURIComponent(draftId)}`, (d) => (Array.isArray(d.items) ? {
        items: d.items as Item[], method: String(d.method ?? ""), method_label: String(d.method_label ?? ""),
        target_payment_date: String(d.target_payment_date ?? ""),
    } as Cart : undefined), { nihil404: true }), [draftId]));
    const c = cart.data ?? undefined;
    const panin = c?.method === "BANK_PANIN";
    const principals = useMemo(() => [...new Set((c?.items ?? []).map((i) => i.principle))].sort(), [c]);
    const kunciPrincipal = principals.join("\u0000");

    // Rekening tiap principal (rute Panin): fungsi pencocokan yang sama dengan cart/submit (find_best_match), dicek sebelum Ajukan.
    const [rek, muatRek] = useLoad(useCallback(async (): Promise<Load<Record<string, Rekening>>> => {
        const daftar = kunciPrincipal ? kunciPrincipal.split("\u0000") : [];
        if (!panin || izin.lihatSppd || daftar.length === 0) return { status: "siap", data: {} };
        const hasil = await Promise.all(daftar.map((p) => baca(`/api/bank-data/lookup?principle=${encodeURIComponent(p)}`, (d) => (typeof d.status === "string" ? d as unknown as Rekening : undefined))));
        const gagal = hasil.find((h) => h.status === "galat");
        if (gagal) return { status: "galat", error: gagal.error };
        return { status: "siap", data: Object.fromEntries(daftar.map((p, i) => [p, hasil[i].data as Rekening])) };
    }, [kunciPrincipal, panin, izin.lihatSppd]));
    // Owner 16 Des 2026: surat bertanggal BAYAR, jadi nomor perkiraan dibaca untuk bulan tanggal bayar.
    const [tanggal, setTanggal] = useState<string | null>(null);
    const tgl = tanggal ?? c?.target_payment_date ?? "";
    const tglSah = /^\d{4}-\d{2}-\d{2}$/.test(tgl) ? tgl : "";
    const [nomor, muatNomor] = useLoad(useCallback(async () => (panin && !izin.lihatSppd && tglSah
        ? baca(`/payments/sppd/settings?date=${tglSah}`, (d) => {
            // Urutan tidak terbaca = galat ("Nomor belum bisa dibaca"), bukan "terakhir 000".
            const terakhir = angkaJawaban(d.effective_last_sequence);
            const st = (d.settings ?? {}) as { fixed_jaminan_date?: unknown; maturity_months?: unknown; items_per_page?: unknown };
            return terakhir === undefined ? undefined : {
                preview: String(d.preview_number ?? ""), terakhir, jaminan: String(st.fixed_jaminan_date ?? ""),
                jatuhTempo: angkaJawaban(st.maturity_months) ?? 6, perHalaman: angkaJawaban(st.items_per_page) ?? 7,
            } as Nomor;
        })
        : { status: "siap" as const, data: null }), [panin, izin.lihatSppd, tglSah]));

    const [isi, setIsi] = useState<Record<string, Isi>>({});
    const [va, setVa] = useState<Record<string, string>>({});
    const nilai = (it: Item) => isi[it.group_key] ?? isiAwal(it);
    const ubah = (it: Item, p: Partial<Isi>) => setIsi((prev) => ({ ...prev, [it.group_key]: { ...nilai(it), ...p } }));
    const berubah = Object.keys(isi).length > 0 || tanggal !== null || Object.keys(va).length > 0;

    const [dialog, setDialog] = useState(false);
    const [lihatSurat, setLihatSurat] = useState(false);
    const [sadarKosong, setSadarKosong] = useState(false);
    // "Wajib dipilih." baru tampil sesudah isian jenis disentuh (No 123); tanda wajib + alasan di kaki sudah ada sejak awal.
    const [disentuh, setDisentuh] = useState<ReadonlySet<string>>(new Set());
    const [hasil, setHasil] = useState<{ id: string; files: Berkas[]; tanggal: string; tampil: number } | null>(null);
    // Server menghitung ulang nilai bayar dari rekaman TERKINI saat Ajukan (payments.py cart/submit), bukan dari angka layar:
    // langkah 3 membaca pengajuan yang tercatat dan memperingatkan bila berbeda. ponytail: pencegahan tuntas (`expected_total` + 409)
    // = perubahan server, lintas slice.
    const idHasil = hasil?.id ?? "";
    const [tercatat, muatTercatat] = useLoad(useCallback(async (): Promise<Load<number | null>> => (idHasil
        ? baca(`/payments/submissions/${encodeURIComponent(idHasil)}`, (d) => angkaJawaban((d.data as { total_pembayaran?: unknown } | undefined)?.total_pembayaran))
        : { status: "siap", data: null }), [idHasil]));
    // Jawaban tidak pasti: kunci sampai draf terbaca ulang (referensi data berganti).
    const [kunciPada, setKunciPada] = useState<Cart | null | undefined>(undefined);
    const tidakPasti = kunciPada !== undefined;
    const masihTerkunci = tidakPasti && (kunciPada === cart.data || cart.status !== "siap");
    useUnsavedGuard(berubah && !hasil);

    const items = c?.items ?? [];
    const baris = items.map((it) => {
        const v = nilai(it);
        const pot = jumlahPotongan(it, v);
        const galatIsian = { potongan: galatPotongan(v.potongan, it.total), klaim: galatPotongan(v.klaim, it.total), pembelian: galatPotongan(v.pembelian, it.total) };
        const galat = berjenis(it) ? galatIsian.klaim ?? galatIsian.pembelian ?? (pot > it.total ? "Potongan klaim + pembelian melebihi nilai invoice." : undefined) : galatIsian.potongan;
        return { it, v, galat, galatIsian, bayar: galat ? NaN : Math.max(it.total - pot, 0), pot: galat ? NaN : pot };
    });
    const totalInvoice = items.reduce((a, it) => a + it.total, 0);
    const totalBayar = baris.reduce((a, b) => a + (Number.isNaN(b.bayar) ? 0 : b.bayar), 0);
    const totalPotongan = baris.reduce((a, b) => a + (Number.isNaN(b.pot) ? 0 : b.pot), 0);
    const rekeningGagal = panin && !izin.lihatSppd && rek.status === "siap"
        ? principals.filter((p) => { const r = rek.data?.[p]; return !r || r.status !== "matched" || !r.data; }) : [];
    const rekeningOf = (p: string): RekeningPrincipal => {
        const r = rek.status === "siap" ? rek.data?.[p] : undefined;
        return r ? { cocok: r.status === "matched" && Boolean(r.data), kosong: Boolean(r.data) && !r.data!.has_rekening, vaPerTransaksi: Boolean(r.data?.va_per_transaksi) } : undefined;
    };
    // Rekening kosong: TRF = surat bolong (server menolak) -> Ajukan dikunci; DF = memang tanpa rekening -> wajib dicentang sadar.
    const trfKosong = panin ? baris.filter((b) => b.v.jenis === "TRF" && rekeningOf(b.it.principle)?.kosong).map((b) => b.it.principle) : [];
    const dfvaKosong = panin ? baris.filter((b) => b.v.jenis === "DF" && rekeningOf(b.it.principle)?.kosong).map((b) => b.it.principle) : [];
    // No. VA per invoice (jenis VA): isian layar menimpa yang tersimpan; dibersihkan seperti server (spasi, titik, strip dibuang).
    // Wajib untuk SPPD (rute Panin). Owner 19 Des 2026: satu VA boleh untuk beberapa invoice principal yang sama (satu transfer sebesar
    // jumlahnya); dipakai principal lain = ditolak (server juga menolak VA milik rekaman di luar keranjang ini,
    // kecuali VA tetap URC: shared._PRINCIPAL_VA_TETAP).
    const bersihVa = (x: string) => x.replace(/[ .-]/g, "");
    const vaRekaman = (r: RekamanKeranjang) => va[r.record_id] ?? r.nomor_va ?? "";
    const galatVa: Record<string, string | undefined> = {};
    const vaDipakai = new Map<string, string>();
    for (const b of baris) if (b.v.jenis === "VA") for (const r of b.it.rekaman ?? []) {
        const x = bersihVa(vaRekaman(r));
        if (!x) galatVa[r.record_id] = panin ? "Wajib diisi untuk SPPD." : undefined;
        else if (!/^[0-9]{8,30}$/.test(x)) galatVa[r.record_id] = "No. VA harus 8–30 digit angka.";
        else if ((vaDipakai.get(x) ?? b.it.group_key) !== b.it.group_key) galatVa[r.record_id] = `Sudah dipakai ${vaDipakai.get(x)!.split("||")[0]}.`;
        else vaDipakai.set(x, b.it.group_key);
    }
    /** Transfer per nomor VA (cermin _sppd_rows_for_groups): invoice ber-VA sama = satu transfer. Yang belum sah tidak dihitung. */
    const transferVa = (it: Item) => {
        const per = new Map<string, { va: string; invoice: number; jumlah: number }>();
        for (const r of it.rekaman ?? []) {
            const x = bersihVa(vaRekaman(r));
            if (!x || galatVa[r.record_id]) continue;
            const t = per.get(x) ?? { va: x, invoice: 0, jumlah: 0 };
            per.set(x, { va: x, invoice: t.invoice + 1, jumlah: sen(t.jumlah + r.nilai_invoice) });
        }
        return [...per.values()];
    };
    const vaKurang = (b: (typeof baris)[number]) => (b.v.jenis === "VA" ? (b.it.rekaman ?? []).filter((r) => galatVa[r.record_id]).length : 0);
    const vaPt = panin ? baris.filter((b) => rekeningOf(b.it.principle)?.vaPerTransaksi && b.v.jenis !== "VA").map((b) => b.it.principle) : [];
    const vaPotongan = panin ? baris.filter((b) => b.v.jenis === "VA" && b.pot > 0).map((b) => b.it.principle) : [];
    const hariIni = hariIniWita();
    // Aturan murni O(principal), dihitung tiap render (tanpa memo: lebih murah dari daftar dependensinya).
    const saran = saranKeranjang({
        baris: baris.map((b) => ({ group_key: b.it.group_key, principle: b.it.principle, total: b.it.total, gap: b.it.gap_nilai, potongan: b.pot, jenis: b.v.jenis, vaKurang: vaKurang(b) })),
        tanggal: tgl, hariIni, panin, rekening: Object.fromEntries(principals.map((p) => [p, rekeningOf(p)])),
    });
    const onAksi = (a: Aksi) => {
        const it = "group" in a ? items.find((x) => x.group_key === a.group) : undefined;
        if (a.jenis === "tanggal") setTanggal(a.nilai === c?.target_payment_date ? null : a.nilai);
        else if (a.jenis === "potongan" && it) ubah(it, { potongan: "", klaim: "", pembelian: "", [a.ke ?? "potongan"]: a.nilai ? String(Math.round(a.nilai)) : "" });
        else if (a.jenis === "jenisBayar" && it) ubah(it, { jenis: a.nilai });
    };
    const surat = panin && nomor.data ? suratSppd({
        tanggal: tglSah, nomor: `${nomor.data.preview} (perkiraan)`, jaminan: nomor.data.jaminan, jatuhTempoBulan: nomor.data.jatuhTempo,
        perHalaman: nomor.data.perHalaman,
        penerima: baris.flatMap((b) => {
            const d = rek.data?.[b.it.principle]?.data;
            const atasNama = d?.penerima ?? (izin.lihatSppd ? "(dicek saat Ajukan)" : "");
            // Jenis VA: satu blok per nomor VA; invoice yang VA-nya belum sah tetap tampil sebagai blok sendiri.
            if (b.v.jenis === "VA") return [
                ...transferVa(b.it).map((t) => ({ bank: d?.bank ?? "", rekening: t.va, penerima: atasNama, jumlah: t.jumlah })),
                ...(b.it.rekaman ?? []).filter((r) => !bersihVa(vaRekaman(r)) || galatVa[r.record_id])
                    .map((r) => ({ bank: d?.bank ?? "", rekening: bersihVa(vaRekaman(r)), penerima: atasNama, jumlah: r.nilai_invoice })),
            ];
            return [{ bank: d?.bank ?? "", rekening: d?.rekening ?? "", penerima: atasNama, jumlah: Number.isNaN(b.bayar) ? 0 : b.bayar }];
        }),
    }) : null;

    const alasan = izin.keranjang
        ?? (cart.status !== "siap" ? (cart.status === "galat" ? "Keranjang gagal dimuat ulang; muat ulang dulu." : "Keranjang sedang dimuat.") : undefined)
        ?? (masihTerkunci ? "Hasil pengajuan sebelumnya belum pasti; tunggu keranjang dimuat ulang." : undefined)
        ?? (items.length === 0 ? "Keranjang kosong." : undefined)
        ?? (baris.some((b) => !b.v.jenis) ? "Jenis Pembayaran wajib diisi untuk semua baris." : undefined)
        ?? (baris.some((b) => b.galat) ? "Perbaiki potongan yang ditandai dulu." : undefined)
        ?? (!tglSah ? "Isi tanggal bayar Finance." : undefined)
        ?? (panin && !izin.lihatSppd && rek.status === "memuat" ? "Rekening sedang dicek." : undefined)
        ?? (panin && !izin.lihatSppd && rek.status === "galat" ? "Rekening belum bisa dicek; coba lagi sebelum mengajukan." : undefined)
        ?? (rekeningGagal.length ? `Rekening ${rekeningGagal.join(", ")} belum ditemukan di master rekening.` : undefined)
        ?? (trfKosong.length ? `Nomor rekening ${trfKosong.join(", ")} kosong di master; jenis TRF akan mencetak SPPD tanpa rekening.` : undefined)
        ?? (vaPt.length ? `${vaPt.join(", ")} dibayar ke virtual account per transaksi: pilih jenis VA.` : undefined)
        ?? (vaPotongan.length ? `Kosongkan potongan ${vaPotongan.join(", ")}: VA menagih nominal persis tiap invoice.` : undefined)
        ?? (Object.values(galatVa).some(Boolean) ? "Isi No. VA yang sah untuk setiap invoice berjenis VA." : undefined);
    const alasanDialog = alasan ?? (dfvaKosong.length && !sadarKosong ? "Centang dulu bahwa SPPD memuat rekening kosong untuk DF." : undefined);

    async function ajukan() {
        const rows = baris.map(({ it, v, pot }) => ({
            group_key: it.group_key, principle: it.principle, tipe_pengajuan: it.tipe_pengajuan, jenis_pembayaran: v.jenis,
            potongan: pot, nilai_pembayaran: Math.max(it.total - pot, 0), keterangan: v.keterangan,
            ...(berjenis(it) && pot > 0 ? { potongan_rinci: { klaim: angka(v.klaim), pembelian: angka(v.pembelian) } } : {}),
        }));
        const nomorVa = Object.fromEntries(baris.filter((b) => b.v.jenis === "VA").flatMap((b) => (b.it.rekaman ?? [])
            .map((r) => [r.record_id, bersihVa(vaRekaman(r))] as const)).filter(([, x]) => x));
        const res = await tulis("/payments/cart/submit", { draft_id: draftId, target_payment_date: tgl, items: rows, ...(Object.keys(nomorVa).length ? { nomor_va: nomorVa } : {}) });
        if (res.ok) {
            setHasil({ id: String(res.data.submission_id ?? ""), files: Array.isArray(res.data.files) ? (res.data.files as Berkas[]) : [], tanggal: tgl, tampil: totalBayar });
            setDialog(false);
            return;
        }
        if (res.tidakPasti) { setKunciPada(cart.data); muatCart(); }
        else if (res.data?.kode === "REKAMAN_BERUBAH") muatCart(); // rekaman berubah selama Accurate dicek: tampilkan nilai terbaru, isian tetap
        throw new Error(res.error);
    }

    const langkah = (n: number) => <Flow label="Langkah keranjang" steps={["Pilih", "Tinjau", "Diajukan"].map((label, i): FlowStep => ({ label, state: i < n ? "done" : i === n ? "current" : "todo" }))} />;
    const kepala = (judul: string, n: number) => (
        <ObjectPageHeader breadcrumbs={[{ label: "Pembayaran", href: "/payments" }, { label: "Keranjang" }]} title={judul} draft={berubah && !hasil}
            status={<StatusBadge tone="neu">Draf <span className="fi-mono">{draftId}</span></StatusBadge>} flow={langkah(n)}
            attributes={c ? [{ label: "Rute", value: c.method_label || c.method || KOSONG }, { label: "Nilai pembayaran", value: rupiah(totalBayar) }] : undefined} />
    );

    // ── Langkah 3: Diajukan ──
    if (hasil) {
        return (
            <div className="fi-page">
                {kepala("Pengajuan dibuat", 2)}
                <MessageStrip tone="pos" title={`Pengajuan ${hasil.id} dibuat.`}>
                    {items.length} principal berstatus Belum Transfer. Finance melihatnya di halaman Finance tanggal {tanggalTampil(hasil.tanggal)}.
                </MessageStrip>
                {tercatat.status === "siap" && typeof tercatat.data === "number" && Number.isFinite(tercatat.data) ? (
                    <>
                        <p className="fi-small">Nilai bayar tercatat: <b className="fi-tnum">{rupiah(tercatat.data)}</b></p>
                        {Math.abs(tercatat.data - hasil.tampil) >= 1 && (
                            <MessageStrip tone="warn" title={`Nilai bayar tercatat ${rupiah(tercatat.data)} berbeda dari ${rupiah(hasil.tampil)} yang tampil sebelum Ajukan.`}>
                                Nilainya dihitung dari rekaman terbaru, dan rekaman berubah sejak keranjang dibuat. Periksa pengajuan sebelum Finance mentransfer.
                            </MessageStrip>
                        )}
                    </>
                ) : tercatat.status === "memuat" ? <p className="fi-small fi-subtle">Membaca nilai bayar tercatat…</p> : (
                    <MessageStrip tone="warn" title="Nilai bayar tercatat belum terbaca.">
                        {tercatat.status === "galat" ? tercatat.error : "Jawaban server tidak terbaca."} Buka pengajuan untuk memeriksa nilainya.{" "}
                        <Button variant="tertiary" onClick={muatTercatat}>Coba lagi</Button>
                    </MessageStrip>
                )}
                <Section title="Berkas" subtitle="tersimpan dan bisa dibuka lagi dari Pengajuan & SPPD">
                    <div className="fi-sect-in">
                        {(() => {
                            const word = hasil.files.find((f) => /\/sppd_[^/]*\.docx$/.test(f.url));
                            return word && !izin.unduhSppd ? (
                                <div className="fi-btnrow">
                                    <a className="fi-btn fi-btn--primary" href={unduhUrl(word.url)} target="_blank" rel="noopener noreferrer"><Download className="fi-icon" aria-hidden />Unduh Word SPPD (A4)</a>
                                    <span className="fi-small fi-subtle">Buka di Microsoft Word lalu cetak di kertas A4; tidak perlu disunting.</span>
                                </div>
                            ) : null;
                        })()}
                        <ul className="fi-docs" aria-label="Berkas pengajuan">
                            {hasil.files.map((f) => {
                                const sppd = /\/sppd_[^/]*$/.test(f.url);
                                return (
                                    <li key={f.url} className="fi-doc">
                                        <b><FileText className="fi-icon" aria-hidden /> {f.label}</b>
                                        {sppd && izin.unduhSppd
                                            ? <span className="fi-small fi-subtle">{izin.unduhSppd}</span>
                                            : <a href={unduhUrl(f.url)} target="_blank" rel="noopener noreferrer">Unduh</a>}
                                    </li>
                                );
                            })}
                        </ul>
                    </div>
                </Section>
                <Section title="Alur dokumen">
                    <div className="fi-dflow">
                        <span className="fi-dnode"><b>{items.length} principal</b><span>Pembayaran</span></span>
                        <span aria-hidden>→</span>
                        <span className="fi-dnode"><b className="fi-mono">Draf {draftId}</b><span>keranjang</span></span>
                        <span aria-hidden>→</span>
                        <Link className="fi-dnode" href={`/payments/pengajuan/${encodeURIComponent(hasil.id)}`}><b className="fi-mono">Pengajuan {hasil.id}</b><span>{panin ? "SPPD Bank Panin" : "Non Panin"}</span></Link>
                        <span aria-hidden>→</span>
                        <span className="fi-dnode" data-off="true"><b>Finance</b><span>{tanggalTampil(hasil.tanggal)}</span></span>
                        <span aria-hidden>→</span>
                        <span className="fi-dnode" data-off="true"><b>Pembayaran Pembelian</b><span>belum</span></span>
                    </div>
                </Section>
                <FooterToolbar message="Pengajuan selesai; rekamannya terkunci sampai Finance mengembalikannya (Ajukan Ulang).">
                    <Link className="fi-btn fi-btn--secondary" href="/payments"><ArrowLeft className="fi-icon" aria-hidden />Pembayaran</Link>
                    <Link className="fi-btn fi-btn--primary" href={`/payments/pengajuan/${encodeURIComponent(hasil.id)}`}><FileText className="fi-icon" aria-hidden />Buka pengajuan</Link>
                </FooterToolbar>
            </div>
        );
    }

    // ── Memuat / Galat / Kosong ──
    let isi_: ReactNode;
    // Galat memuat ulang di atas keranjang kosong tetap galat — jangan tampil sebagai kosong.
    if (cart.status === "galat" && (cart.data === undefined || (cart.data !== null && cart.data.items.length === 0))) {
        isi_ = <ErrorState title="Keranjang gagal dimuat" message={cart.error} onRetry={muatCart} />;
    } else if (cart.data === undefined) {
        isi_ = <><Skeleton rows={3} label="Memuat keranjang" /><Skeleton rows={5} /></>;
    } else if (cart.data === null) {
        isi_ = (
            <>
                {tidakPasti && <MessageStrip tone="warn" title="Draf sudah terpakai.">Pengajuan kemungkinan sudah dibuat oleh kiriman yang jawabannya belum pasti. Jangan ajukan lagi; periksa di Pengajuan & SPPD.</MessageStrip>}
                <EmptyState title="Keranjang tidak ditemukan atau sudah diajukan"
                    message="Draf ini sudah diajukan atau bukan milik akun Anda. Lihat Pengajuan & SPPD, atau buat keranjang baru dari Pembayaran."
                    action={<div className="fi-btnrow"><Link className="fi-btn fi-btn--secondary" href="/payments">Pembayaran</Link><Link className="fi-btn fi-btn--primary" href="/payments/pengajuan">Pengajuan & SPPD</Link></div>} />
            </>
        );
    } else if (items.length === 0) {
        isi_ = <EmptyState title="Keranjang ini kosong" message="Rekamannya sudah diajukan lewat pengajuan lain atau dihapus. Kembali ke Pembayaran dan pilih rekaman yang siap."
            action={<Link className="fi-btn fi-btn--secondary" href="/payments"><ArrowLeft className="fi-icon" aria-hidden />Pembayaran</Link>} />;
    } else {
        const c2 = cart.data;
        isi_ = (
            <div className={cart.status === "memuat" ? "fi-busy grid gap-4" : "grid gap-4"} aria-busy={cart.status === "memuat" || undefined}>
                {cart.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang keranjang.">{cart.error} Yang tampil adalah hasil sebelumnya; Ajukan belum bisa dipakai. <Button variant="tertiary" onClick={muatCart}>Coba lagi</Button></MessageStrip>}
                {tidakPasti && <MessageStrip tone="warn" title="Hasil pengajuan sebelumnya belum pasti.">
                    {masihTerkunci ? BELUM_PASTI : "Draf masih ada saat dimuat ulang. Bila kiriman tadi masih diproses, pengajuan kedua ditolak (tidak ganda). Periksa Pengajuan & SPPD sebelum mengajukan lagi."}{" "}
                    <Link href="/payments/pengajuan">Pengajuan & SPPD</Link>
                </MessageStrip>}
                {rekeningGagal.length > 0 && <MessageStrip tone="neg" title={`Rekening ${rekeningGagal.join(", ")} tidak ditemukan di master rekening.`}>
                    SPPD Bank Panin butuh rekening setiap principal. Samakan namanya di Format SPPD › Data rekening, atau ajukan lewat rute Non Panin di keranjang baru.{" "}
                    <Button variant="tertiary" onClick={muatRek}>Cek ulang rekening</Button>
                </MessageStrip>}
                {panin && !izin.lihatSppd && rek.status === "galat" && <MessageStrip tone="neg" title="Rekening belum bisa dicek.">{rek.error} Ajukan belum bisa dipakai sampai rekening terbaca. <Button variant="tertiary" onClick={muatRek}>Coba lagi</Button></MessageStrip>}
                <Section title="Rute & tanggal">
                    <div className="fi-sect-in">
                        <KeyValues items={[
                            ["Rute", panin ? "Bank Panin: satu SPPD untuk semua principal di keranjang" : "Non Panin: tanpa SPPD; berkas invoice per principal"],
                            ...(panin ? [["Nomor SPPD bila diajukan", izin.lihatSppd ? <span key="n" className="fi-small fi-subtle">{izin.lihatSppd}</span>
                                : nomor.status === "galat" ? <span key="n" className="fi-why">Nomor belum bisa dibaca ({nomor.error}) <Button variant="tertiary" onClick={muatNomor}>Coba lagi</Button></span>
                                    : nomor.data ? <span key="n"><b className="fi-mono">{nomor.data.preview}</b> <span className="fi-small fi-subtle">perkiraan dari Format SPPD · terakhir {String(nomor.data.terakhir).padStart(3, "0")}; nomor pastinya ditetapkan saat diajukan</span></span>
                                        : "…"] as [string, ReactNode]] : []),
                        ]} />
                        <FormField label="Tanggal bayar Finance" required help={`Finance melihat pengajuan ini di halaman Finance pada tanggal ini (Finance membuka tanggal hari ini ${tanggalTampil(hariIniWita())} WITA).${panin ? " Surat SPPD juga bertanggal ini." : ""}`}>
                            {(a) => <input {...a} className="fi-input" style={{ maxWidth: 220 }} type="date" value={tgl} onChange={(e) => setTanggal(e.target.value === c2.target_payment_date ? null : e.target.value)} />}
                        </FormField>
                        {panin && (
                            <div className="fi-btnrow">
                                <Button icon={<FileText className="fi-icon" aria-hidden />} disabled={!surat} disabledReason={izin.lihatSppd ?? "Nomor dan setelan SPPD belum terbaca."} onClick={() => setLihatSurat(true)}>Pratinjau surat SPPD (A4)…</Button>
                                {surat && <span className="fi-small fi-subtle fi-tnum">±{surat.halaman} lembar A4 · {items.length} penerima · {nomor.data?.perHalaman} per halaman</span>}
                            </div>
                        )}
                    </div>
                </Section>
                <Pendamping saran={saran} onAksi={onAksi} label="Saran untuk keranjang" />
                <Section title="Rincian" subtitle={`${items.length} principal · ${rupiah(totalInvoice)}`}>
                    <div className="fi-sect-in">
                        {baris.map(({ it, v, galat, galatIsian, bayar, pot }) => {
                            const r = rek.data?.[it.principle];
                            return (
                                <article key={it.group_key} className="fi-panel" aria-label={`${it.principle} ${it.tipe_pengajuan}`}>
                                    <div className="fi-page-bar">
                                        <b>{it.principle}</b><span className="fi-small fi-subtle">{it.tipe_pengajuan}</span><span className="fi-spacer" />
                                        {panin && !izin.lihatSppd && (rek.status === "memuat" ? <StatusBadge tone="neu" busy>Mengecek rekening</StatusBadge>
                                            : rek.status === "galat" ? <StatusBadge tone="warn">Rekening belum dicek</StatusBadge>
                                                : r?.status === "matched" && r.data?.va_per_transaksi ? <StatusBadge tone="info">VA per transaksi</StatusBadge>
                                                : r?.status === "matched" && r.data ? <StatusBadge tone={r.data.has_rekening ? "pos" : "warn"}>{r.data.has_rekening ? "Rekening cocok" : "Rekening kosong"}</StatusBadge>
                                                    : <StatusBadge tone="neg">Rekening tidak ditemukan</StatusBadge>)}
                                    </div>
                                    <span className="fi-codes">{it.invoice_concat || KOSONG}</span>
                                    {panin && r?.data && <span className="fi-small fi-subtle">{[r.data.bank, r.data.rekening, r.data.penerima].filter(Boolean).join(" · ")}</span>}
                                    {panin && r && r.status !== "matched" && <span className="fi-small fi-why">{r.status === "ambiguous" ? "Lebih dari satu rekening cocok di master." : "Nama ini tidak cocok dengan master rekening."}</span>}
                                    <div className="fi-formgrid">
                                        {berjenis(it) ? JENIS_POTONGAN.map(([k, l]) => (
                                            <FormField key={k} label={`${l} ${it.principle}`} error={galatIsian[k]} help={`Akun ${AKUN_POTONGAN[k].no} ${AKUN_POTONGAN[k].nama}`}>
                                                {(a) => <input {...a} className="fi-input fi-tnum" inputMode="decimal" placeholder="0" value={v[k]} onChange={(e) => ubah(it, { [k]: e.target.value })} />}
                                            </FormField>
                                        )) : (
                                            <FormField label={`Potongan ${it.principle}`} error={galatIsian.potongan}>
                                                {(a) => <input {...a} className="fi-input fi-tnum" inputMode="decimal" placeholder="0" value={v.potongan} onChange={(e) => ubah(it, { potongan: e.target.value })} />}
                                            </FormField>
                                        )}
                                        <FormField label={`Jenis pembayaran ${it.principle}`} required error={v.jenis || !disentuh.has(it.group_key) ? undefined : "Wajib dipilih."}>
                                            {(a) => <select {...a} className="fi-input" value={v.jenis} onChange={(e) => ubah(it, { jenis: e.target.value })}
                                                onBlur={() => setDisentuh((s) => new Set(s).add(it.group_key))}>
                                                <option value="">Pilih…</option>{JENIS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                                            </select>}
                                        </FormField>
                                        <FormField label={`Keterangan ${it.principle}`}>
                                            {(a) => <input {...a} className="fi-input" value={v.keterangan} onChange={(e) => ubah(it, { keterangan: e.target.value })} />}
                                        </FormField>
                                    </div>
                                    <p className="fi-small fi-tnum">Nilai invoice {rupiah(it.total)}{pot > 0 ? ` − potongan ${rupiah(pot)}` : ""} · nilai bayar <b>{Number.isNaN(bayar) ? KOSONG : rupiah(bayar)}</b></p>
                                    {galat && !galatIsian.klaim && !galatIsian.pembelian && !galatIsian.potongan && <p className="fi-small fi-why" role="alert">{galat}</p>}
                                    {v.jenis === "VA" && (it.rekaman?.length ?? 0) > 0 && (<>
                                        <div className="fi-formgrid" role="group" aria-label={`No. VA per invoice ${it.principle}`}>
                                            {it.rekaman!.map((rr) => (
                                                <FormField key={rr.record_id} label={`No. VA ${rr.invoice_no || rr.no_lpb || rr.record_id}`} required={panin} error={galatVa[rr.record_id]}
                                                    help={`${rr.no_lpb || rr.record_id} · ${rupiah(rr.nilai_invoice)} · dari tagihan principal`}>
                                                    {(a) => <input {...a} className="fi-input fi-mono" inputMode="numeric" autoComplete="off" value={vaRekaman(rr)}
                                                        onChange={(e) => setVa((p) => ({ ...p, [rr.record_id]: e.target.value }))} />}
                                                </FormField>
                                            ))}
                                        </div>
                                        {(() => {
                                            const transfer = transferVa(it), kosong = it.rekaman!.filter((r) => !bersihVa(vaRekaman(r)));
                                            return <>
                                                {transfer.length === 1 && kosong.length > 0 && (
                                                    <Button variant="tertiary" onClick={() => setVa((p) => ({ ...p, ...Object.fromEntries(kosong.map((r) => [r.record_id, transfer[0].va])) }))}>
                                                        Pakai VA {transfer[0].va} untuk {kosong.length} invoice yang kosong</Button>
                                                )}
                                                {transfer.length > 0 && (
                                                    <p className="fi-small fi-tnum" role="status">{transfer.length} transfer: {transfer.map((t) => `VA ${t.va} · ${t.invoice} invoice · ${rupiah(t.jumlah)}`).join("; ")}</p>
                                                )}
                                            </>;
                                        })()}
                                    </>)}
                                </article>
                            );
                        })}
                        <KeyValues items={[["Total invoice", rupiah(totalInvoice)], ["Potongan", rupiah(totalPotongan)], ["Nilai pembayaran", <b key="b">{rupiah(totalBayar)}</b>]]} />
                        {panin && izin.lihatSppd && <MessageStrip tone="info" title="Rekening tidak bisa dicek dari akun ini.">{izin.lihatSppd} Rekening tetap diperiksa saat Ajukan.</MessageStrip>}
                    </div>
                </Section>
            </div>
        );
    }

    const siap = cart.data && items.length > 0;
    return (
        <div className="fi-page">
            {kepala("Keranjang pengajuan", 1)}
            {isi_}
            {siap && (
                <FooterToolbar message={alasan ? <span className="fi-why">{alasan}</span> : <span className="fi-sum">{rupiah(totalBayar)}{panin && nomor.data ? ` · SPPD ${nomor.data.preview}` : ""}</span>}>
                    <Link className="fi-btn fi-btn--tertiary" href="/payments"><ArrowLeft className="fi-icon" aria-hidden />Kembali</Link>
                    <Button variant="primary" icon={<Send className="fi-icon" aria-hidden />} disabled={Boolean(alasan)} disabledReason={alasan} onClick={() => { setSadarKosong(false); setDialog(true); }}>Ajukan ke Finance…</Button>
                </FooterToolbar>
            )}
            <ConfirmDialog alasanTerlihat open={dialog} onClose={() => setDialog(false)} title={`Ajukan ${items.length} principal ke Finance?`} tag={panin ? "SPPD" : "Non Panin"}
                confirmLabel="Ajukan ke Finance" confirmDisabled={alasanDialog} onConfirm={ajukan}
                facts={[
                    ["Rute", panin ? `Bank Panin · 1 SPPD untuk ${items.length} principal` : "Non Panin · tanpa SPPD"],
                    ...(panin ? [["Nomor SPPD", nomor.data ? <span key="n" className="fi-mono">{nomor.data.preview} (perkiraan)</span> : "dibaca saat diajukan"] as [string, ReactNode]] : []),
                    ["Nilai pembayaran", <span key="v"><b>{rupiah(totalBayar)}</b> (potongan {rupiah(totalPotongan)})</span>],
                    ["Tanggal bayar Finance", `${tanggalTampil(tgl)} (WITA)`],
                    ...(panin && !izin.lihatSppd ? [["Rekening", `${principals.length - rekeningGagal.length} dari ${principals.length} cocok di master`] as [string, string]] : []),
                    ...(surat ? [["Cetak", `±${surat.halaman} lembar A4`] as [string, string]] : []),
                ]}>
                {panin && <MessageStrip tone="info" title="Nomor SPPD terpakai saat diajukan dan tidak kembali bila pengajuan dibatalkan." />}
                {dfvaKosong.length > 0 && (
                    <label className="fi-check">
                        <input type="checkbox" checked={sadarKosong} onChange={(e) => setSadarKosong(e.target.checked)} />
                        <span>Saya sadar baris Nomor Rekening di SPPD kosong untuk {dfvaKosong.join(", ")} (jenis DF, tanpa rekening).</span>
                    </label>
                )}
            </ConfirmDialog>
            {surat && <DialogSurat open={lihatSurat} onClose={() => setLihatSurat(false)} surat={surat} />}
        </div>
    );
}

/** Pratinjau surat SPPD per lembar A4 (baca saja): isi = yang akan dicetak render_sppd_docx; nomor final ditetapkan saat Ajukan. */
function DialogSurat({ open, onClose, surat }: { open: boolean; onClose: () => void; surat: NonNullable<ReturnType<typeof suratSppd>> }) {
    const titleId = useId();
    return (
        <Dialog open={open} onClose={onClose} labelledBy={titleId} className="fi-dialog fi-dialog--a4" closeOnBackdrop>
            {open && (
                <>
                    <header>
                        <div><span className="fi-tag" data-tone="info">A4</span><h2 id={titleId}>Pratinjau surat SPPD</h2></div>
                        <button type="button" className="fi-btn fi-btn--icon" aria-label="Tutup" onClick={onClose}><X className="fi-icon" aria-hidden /></button>
                    </header>
                    <div className="fi-dialog-body">
                        <KeyValues items={[
                            ["Tanggal surat", surat.tanggal], ["Nomor", <span key="n" className="fi-mono">{surat.nomor}</span>],
                            ["Jaminan tertanggal", surat.jaminan || KOSONG], ["Jatuh tempo bank", surat.jatuhTempo || KOSONG],
                            ["Perkiraan cetak", `${surat.halaman} lembar A4 · ${surat.penerima.length} penerima`],
                        ]} />
                        {surat.penerima.some((p) => !p.rekening) && <MessageStrip tone="warn" title="Ada penerima tanpa nomor rekening.">Ditandai merah di lembar; jenis TRF ditolak, DF/VA wajib dikonfirmasi.</MessageStrip>}
                        <LembarSppd surat={surat} />
                    </div>
                </>
            )}
        </Dialog>
    );
}
