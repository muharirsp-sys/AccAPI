/*
 * Tujuan: Dialog layar Rekaman pembayaran (Fiori S6a, it08): `unggah` (pratinjau dry_run → Simpan), `manual` (CBD/NON_LPB dengan Jenis
 *   dan Nomor dokumen), `keranjang` (rute + tanggal bayar Finance WITA → cart/create), rincian rekaman (isian draf, kunci dari server),
 *   `hapus` (satu rekaman tanpa kunci). Pengganti form unggah/manual, window.confirm/prompt, dan Hapus Ceklis di page.tsx lama.
 * Caller: app/(dashboard)/payments/Rekaman.tsx.
 * Dependensi: ./bersama (tulis, unduhUrl), components/fiori/*, components/ui/Dialog, lib/payments-ui (ISIAN, nilaiAwal, galatIsian, …),
 *   lib/promo-ui (rupiah), lib/tampil (KOSONG).
 * Main Functions: DialogUnggah, DialogManual, DialogKeranjang, RincianRekaman, DialogHapus.
 * Side Effects: POST /payments/upload?dry_run=1|0 (payments.edit), /payments/manual/add (payments.edit), /payments/cart/create
 *   (payments.edit), /payments/delete (payments.delete) — semua dengan CSRF lewat ./bersama.
 *
 * Jawaban tidak pasti di dialog mana pun: pesan "belum pasti", halaman memuat ulang, dan tombol konfirmasi dialog itu dikunci sampai
 * dialog ditutup — pengguna memeriksa daftar dulu sebelum mengulang (unggah/manual tidak idempoten di server).
 */
"use client";

import { useCallback, useId, useRef, useState, type ReactNode } from "react";
import { Lock, Trash2, X } from "lucide-react";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import Dialog from "@/components/ui/Dialog";
import {
    ISIAN, LABEL_TIPE, STATUS_REKAMAN, angka, besokWita, cbdBerjalan, galatIsian, hariIniWita, nilaiAwal, statusRekaman, tanggalTampil, tipeRekaman,
    type Isian, type Rekaman as Baris,
} from "@/lib/payments-ui";
import { rupiah } from "@/lib/promo-ui";
import { PeringatanTanggalLampau, baca, tulis, unduhUrl } from "./bersama";
import { KOSONG } from "@/lib/tampil";

type Selesai = (p: { pesan: string }) => void;
const nama = (r: Baris) => r.no_lpb || r.record_id;
const KUNCI_PASTI = "Hasil sebelumnya belum pasti; tutup dialog dan periksa daftar dulu sebelum mengulang.";

type LaporanLpb = { rows?: number; total_nilai_win?: number; total_nilai_invoice?: number; duplicates?: string[]; duplicates_in_file?: string[]; dilengkapi?: string[]; invalid?: string[]; error?: string; can_apply?: boolean; added?: number };
/** Pratinjau selalu terikat ke berkasnya (`untuk`): laporan berkas lain tidak pernah dipasangkan dengan Simpan. */
type Pratinjau = { untuk: File } & ({ status: "memuat" } | { status: "siap"; data: LaporanLpb } | { status: "galat"; error: string });

const daftar = (xs: string[] | undefined, n = 5) => (xs?.length ? `${xs.slice(0, n).join(", ")}${xs.length > n ? ` dan ${xs.length - n} lainnya` : ""}` : "0");

/** Unggah LPB: pilih berkas → pratinjau server (`?dry_run=1`, tanpa tulis) → Simpan (`?dry_run=0`). Satu masalah = tidak ada yang ditulis. */
export function DialogUnggah({ open, onClose, izin, kunci, onSelesai, onTidakPasti }: {
    open: boolean; onClose: () => void; izin?: string; kunci?: string; onSelesai: Selesai; onTidakPasti: () => void;
}) {
    const [berkas, setBerkas] = useState<File | null>(null);
    const [pratinjau, setPratinjau] = useState<Pratinjau | null>(null);
    const [belumPasti, setBelumPasti] = useState(false);
    const [kunciInput, setKunciInput] = useState(0);
    // Urutan permintaan pratinjau: jawaban untuk berkas yang sudah diganti/dialog yang sudah ditutup diabaikan (pilih A lalu B).
    const urut = useRef(0);
    const tutup = () => { urut.current += 1; setBerkas(null); setPratinjau(null); setBelumPasti(false); setKunciInput((k) => k + 1); onClose(); };

    async function pilih(file: File | null) {
        const ke = ++urut.current;
        setBerkas(file);
        setPratinjau(file ? { status: "memuat", untuk: file } : null);
        if (!file) return;
        const fd = new FormData();
        fd.append("file", file);
        const res = await tulis("/payments/upload?dry_run=1", fd);
        if (ke !== urut.current) return;
        if (res.ok) setPratinjau({ status: "siap", data: res.data as LaporanLpb, untuk: file });
        else setPratinjau({ status: "galat", untuk: file, error: res.tidakPasti ? "Pratinjau tidak terbaca (koneksi atau server). Pilih berkasnya lagi untuk mencoba; belum ada yang disimpan." : res.error });
    }

    // Hanya pratinjau milik berkas yang sedang dipilih yang berlaku.
    const segar = pratinjau && pratinjau.untuk === berkas ? pratinjau : null;
    const lap = segar?.status === "siap" ? segar.data : null;
    const alasan = izin ?? kunci ?? (belumPasti ? KUNCI_PASTI : !berkas ? "Pilih berkas LPB dulu."
        : !segar || segar.status === "memuat" ? "Pratinjau sedang dibuat."
            : !lap ? "Pratinjau gagal; berkas ini belum bisa disimpan."
                : !lap.can_apply ? "Perbaiki masalah di pratinjau dulu; satu masalah membatalkan seluruh berkas." : undefined);

    async function simpan() {
        if (!berkas) return;
        const fd = new FormData();
        fd.append("file", berkas);
        const res = await tulis("/payments/upload?dry_run=0", fd);
        if (res.ok) {
            const n = Number(res.data.added ?? 0);
            const lengkap = Array.isArray(res.data.dilengkapi) ? res.data.dilengkapi.length : 0;
            const nama = berkas.name;
            tutup();
            onSelesai({ pesan: `${n} LPB dari ${nama} tersimpan${lengkap ? `, ${lengkap} LPB dari Accurate dilengkapi` : ""}. Baris baru ditandai “Baru”: yang invoicenya lengkap ada di kartu Siap diajukan, selebihnya di Draf.` });
            return;
        }
        if (res.tidakPasti) { setBelumPasti(true); onTidakPasti(); }
        else if (res.data) setPratinjau({ status: "siap", data: { ...(res.data as LaporanLpb), can_apply: false }, untuk: berkas });
        throw new Error(res.tidakPasti ? res.error : `${res.error} Tidak ada yang disimpan.`);
    }

    return (
        <ConfirmDialog alasanTerlihat open={open} onClose={tutup} title={berkas ? `Unggah ${berkas.name}?` : "Unggah LPB"} tag="Pratinjau"
            confirmLabel={lap?.rows ? `Simpan ${lap.rows} LPB` : "Simpan"} confirmDisabled={alasan} onConfirm={simpan}
            facts={lap ? [
                ["Baris", `${lap.rows ?? 0} LPB`],
                ["Total nilai WIN", rupiah(lap.total_nilai_win ?? 0)],
                ["Total nilai invoice", rupiah(lap.total_nilai_invoice ?? 0)],
                ...(lap.dilengkapi?.length ? [["Melengkapi LPB dari Accurate", daftar(lap.dilengkapi)] as [string, ReactNode]] : []),
                ["No. LPB sudah ada di sistem", daftar(lap.duplicates)],
                ["Ganda di berkas", daftar(lap.duplicates_in_file)],
                ["Baris tidak valid", daftar(lap.invalid, 3)],
            ] : undefined}
        >
            <FormField label="Berkas LPB (.xlsx/.xls)" required help="Pratinjau dibuat otomatis; belum ada yang disimpan. Berkas cadangan pembayaran tidak diunggah dari sini; pemulihan cadangan ada di Format SPPD.">
                {(a) => <input key={kunciInput} {...a} className="fi-input" type="file" accept=".xlsx,.xls" onChange={(e) => void pilih(e.target.files?.[0] ?? null)} />}
            </FormField>
            <p className="fi-small"><a href={unduhUrl("/payments/template")} target="_blank" rel="noopener noreferrer">Unduh template LPB</a></p>
            {segar?.status === "memuat" && <MessageStrip tone="info" title="Membuat pratinjau…" />}
            {segar?.status === "galat" && <MessageStrip tone="neg" title="Pratinjau gagal.">{segar.error}</MessageStrip>}
            {lap?.error && <MessageStrip tone="neg" title="Berkas ini belum bisa disimpan.">{lap.error}</MessageStrip>}
            {lap && lap.can_apply && <MessageStrip tone="pos" title="Berkas ini siap disimpan.">Semua baris akan disimpan sebagai rekaman baru; belum ada yang disimpan sekarang.</MessageStrip>}
        </ConfirmDialog>
    );
}

/** Tambah manual CBD / NON_LPB. NON_LPB WAJIB Jenis dan Nomor dokumen (dulu isiannya tidak ada → selalu gagal, it08 #5). */
export function DialogManual({ open, onClose, izin, kunci, onSelesai, onTidakPasti }: {
    open: boolean; onClose: () => void; izin?: string; kunci?: string; onSelesai: Selesai; onTidakPasti: () => void;
}) {
    const awal = { tipe: "CBD" as "CBD" | "NON_LPB", principle: "", invoice_no: "", no_lpb: "", jenis_dokumen: "", nomor_dokumen: "", nilai: "" };
    const [f, setF] = useState(awal);
    const [belumPasti, setBelumPasti] = useState(false);
    const tutup = () => { setF(awal); setBelumPasti(false); onClose(); };
    const set = (k: keyof typeof awal) => (v: string) => setF((p) => ({ ...p, [k]: v }));
    const nilai = angka(f.nilai);
    const galatNilai = !f.nilai.trim() ? undefined : Number.isNaN(nilai) ? `“${f.nilai}” bukan angka rupiah. Contoh: 3.250.000` : nilai <= 0 ? "Nilai invoice wajib lebih dari 0." : undefined;
    const alasan = izin ?? kunci ?? (belumPasti ? KUNCI_PASTI : !f.principle.trim() ? "Isi principal dulu."
        : !f.nilai.trim() ? "Isi nilai invoice dulu." : galatNilai ?? (f.tipe === "NON_LPB" && (!f.jenis_dokumen.trim() || !f.nomor_dokumen.trim()) ? "Tagihan tanpa LPB wajib Jenis dokumen dan Nomor dokumen." : undefined));

    async function simpan() {
        const body = {
            tipe_pengajuan: f.tipe, no_lpb: f.tipe === "NON_LPB" ? f.no_lpb.trim() : "", principle: f.principle.trim(), invoice_no: f.invoice_no.trim(),
            nilai_invoice: nilai, jenis_dokumen: f.tipe === "NON_LPB" ? f.jenis_dokumen.trim() : "", nomor_dokumen: f.tipe === "NON_LPB" ? f.nomor_dokumen.trim() : "",
        };
        const res = await tulis("/payments/manual/add", body);
        if (res.ok) {
            const pesan = `Pengajuan ${f.tipe} ${body.principle} ${rupiah(nilai)} ditambahkan.`;
            tutup();
            onSelesai({ pesan });
            return;
        }
        if (res.tidakPasti) { setBelumPasti(true); onTidakPasti(); }
        throw new Error(res.error);
    }

    return (
        <ConfirmDialog alasanTerlihat open={open} onClose={tutup} title="Tambah pengajuan manual" tag="CBD / tanpa LPB" confirmLabel="Simpan" confirmDisabled={alasan} onConfirm={simpan}>
            <div className="fi-segs" role="group" aria-label="Tipe">
                {(["CBD", "NON_LPB"] as const).map((x) => <button key={x} type="button" aria-pressed={f.tipe === x} onClick={() => set("tipe")(x)}>{LABEL_TIPE[x]}</button>)}
            </div>
            <div className="fi-formgrid">
                <FormField label="Principal" required>{(a) => <input {...a} className="fi-input" value={f.principle} onChange={(e) => set("principle")(e.target.value)} />}</FormField>
                {f.tipe === "NON_LPB" && <>
                    <FormField label="Jenis dokumen" required>{(a) => <input {...a} className="fi-input" placeholder="mis. Nota Debet" value={f.jenis_dokumen} onChange={(e) => set("jenis_dokumen")(e.target.value)} />}</FormField>
                    <FormField label="Nomor dokumen" required>{(a) => <input {...a} className="fi-input" value={f.nomor_dokumen} onChange={(e) => set("nomor_dokumen")(e.target.value)} />}</FormField>
                    <FormField label="No. referensi" help="Opsional.">{(a) => <input {...a} className="fi-input" value={f.no_lpb} onChange={(e) => set("no_lpb")(e.target.value)} />}</FormField>
                </>}
                <FormField label="No. invoice" help={f.tipe === "CBD" ? "Wajib sebelum diajukan ke keranjang." : undefined}>{(a) => <input {...a} className="fi-input" value={f.invoice_no} onChange={(e) => set("invoice_no")(e.target.value)} />}</FormField>
                <FormField label="Nilai invoice" required error={galatNilai}>{(a) => <input {...a} className="fi-input fi-tnum" inputMode="decimal" placeholder="0" value={f.nilai} onChange={(e) => set("nilai")(e.target.value)} />}</FormField>
            </div>
        </ConfirmDialog>
    );
}

/** Langkah 1 → 2: rute + tanggal bayar Finance (bawaan besok WITA, dikirim eksplisit) → draf keranjang. Draf tidak me-reserve rekaman. */
export function DialogKeranjang({ open, onClose, dipilih, total, alasan, onSelesai, onTidakPasti, onDitolak }: {
    open: boolean; onClose: () => void; dipilih: Baris[]; total: number; alasan?: string; onSelesai: (draftId: string) => void; onTidakPasti: () => void;
    /** Ditolak karena ada LPB yang ternyata lunas di Accurate: data dimuat ulang supaya baris itu langsung tampil terkunci. */
    onDitolak?: () => void;
}) {
    const [rute, setRute] = useState<"" | "BANK_PANIN" | "NON_PANIN">("");
    const [tanggal, setTanggal] = useState(() => besokWita());
    const [belumPasti, setBelumPasti] = useState(false);
    // Setelah draf dibuat, halaman berpindah ke keranjang (bisa lama saat kompilasi/jaringan lambat): tombol dikunci, tanpa draf kedua.
    const [dibuat, setDibuat] = useState(false);
    const idRute = useId();
    const tutup = () => { if (dibuat) return; setRute(""); setTanggal(besokWita()); setBelumPasti(false); onClose(); };
    const principals = new Set(dipilih.map((r) => r.principle));
    const galatTanggal = !/^\d{4}-\d{2}-\d{2}$/.test(tanggal) ? "Isi tanggal bayar Finance." : undefined;
    const blok = dibuat ? "Keranjang dibuat; membuka langkah Tinjau…" : alasan ?? (belumPasti ? KUNCI_PASTI : !rute ? "Pilih rute pembayaran dulu." : galatTanggal);

    async function buat() {
        const res = await tulis("/payments/cart/create", { method: rute, record_ids: dipilih.map((r) => r.record_id), target_payment_date: tanggal });
        if (res.ok && res.data.draft_id) { setDibuat(true); onSelesai(String(res.data.draft_id)); return; }
        if (!res.ok && res.tidakPasti) { setBelumPasti(true); onTidakPasti(); }
        if (!res.ok && res.data?.kode === "LUNAS_DI_ACCURATE") onDitolak?.();
        throw new Error(res.ok ? "Server tidak mengirim nomor draf." : res.error);
    }

    return (
        <ConfirmDialog alasanTerlihat open={open} onClose={tutup} title={`Buat keranjang ${dipilih.length} rekaman?`} tag="Langkah 1 dari 3" confirmLabel="Buat keranjang" confirmDisabled={blok} onConfirm={buat}
            facts={[["Rekaman", `${dipilih.length} rekaman · ${principals.size} principal`], ["Nilai invoice", rupiah(total)], ["Berikutnya", "Tinjau potongan, jenis pembayaran, dan rekening; belum ada yang diajukan."]]}>
            <div className="fi-field" role="radiogroup" aria-labelledby={idRute} aria-required>
                <span id={idRute} className="fi-label">Rute pembayaran<span className="fi-req" aria-hidden>*</span></span>
                <label className="fi-check"><input type="radio" name={idRute} checked={rute === "BANK_PANIN"} onChange={() => setRute("BANK_PANIN")} />
                    <span><b>Bank Panin (SPPD)</b>: dana ditarik dari fasilitas Bank Panin; satu SPPD untuk semua principal di keranjang.</span></label>
                <label className="fi-check"><input type="radio" name={idRute} checked={rute === "NON_PANIN"} onChange={() => setRute("NON_PANIN")} />
                    <span><b>Non Panin</b>: tanpa SPPD; hanya berkas invoice per principal.</span></label>
            </div>
            <FormField label="Tanggal bayar Finance" required error={tanggal ? galatTanggal : undefined}
                help={`Finance melihat pengajuan ini pada tanggal tersebut. Bawaannya besok; hari ini ${tanggalTampil(hariIniWita())}. Bisa diubah lagi di langkah Tinjau.`}>
                {(a) => <input {...a} className="fi-input" type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} />}
            </FormField>
            <PeringatanTanggalLampau tanggal={tanggal} />
        </ConfirmDialog>
    );
}

/** Rincian satu rekaman: kolom yang tidak muat di tabel + isian draf. Rekaman terkunci server = baca-saja dengan alasannya. */
export function RincianRekaman({ baris, onClose, draf, galat, izinUbah, izinHapus, izinHubungkan, onUbah, onHapus, onHubungkan }: {
    baris: Baris | null; onClose: () => void; draf: Partial<Record<Isian, string>>; galat?: string;
    izinUbah?: string; izinHapus?: string; izinHubungkan?: string; onUbah: (k: Isian, v: string) => void; onHapus: () => void;
    /** CBD yang sudah diajukan: hubungkan ke LPB-nya (owner 16 Des 2026). */
    onHubungkan: () => void;
}) {
    const titleId = useId();
    const r = baris;
    const st = r ? STATUS_REKAMAN[statusRekaman(r)] : null;
    const terkunci = r?.locked_reason ? `Terkunci: ${r.locked_reason}.` : undefined;
    const bisaUbah = r ? !terkunci && !izinUbah : false;
    const alasanHapus = terkunci ?? izinHapus;
    const tipe = r ? tipeRekaman(r) : "LPB";
    return (
        <Dialog open={Boolean(r)} onClose={onClose} labelledBy={titleId} className="fi-dialog" closeOnBackdrop>
            {r && st && (
                <>
                    <header>
                        <div>
                            <span className="fi-tag" data-tone="info">{tipe}</span>
                            <h2 id={titleId} className="fi-mono">{nama(r)}</h2>
                        </div>
                        <button type="button" className="fi-btn fi-btn--icon" aria-label="Tutup" onClick={onClose}><X className="fi-icon" aria-hidden /></button>
                    </header>
                    <div className="fi-dialog-body">
                        <span><StatusBadge tone={st.tone}>{st.label}</StatusBadge></span>
                        {terkunci && <MessageStrip tone="warn" title={terkunci}>Isian tidak bisa diubah atau dihapus dari Pembayaran. Status, bukti, dan tanggal transfer milik Finance.</MessageStrip>}
                        {cbdBerjalan(r) && (
                            <MessageStrip tone="info" title="CBD: hubungkan ke LPB setelah barangnya datang.">
                                Pelunasannya diposting Finance setelah semua LPB-nya terhubung.{" "}
                                <Button variant="tertiary" disabled={Boolean(izinHubungkan)} disabledReason={izinHubungkan} onClick={onHubungkan}>Hubungkan LPB…</Button>
                                {izinHubungkan && <span className="fi-why"> {izinHubungkan}</span>}
                            </MessageStrip>
                        )}
                        {statusRekaman(r) === "cbd_lepas" && <MessageStrip tone="warn" title={`Ditandai ${r.accurate_cbd} di Accurate: sudah dibayar di muka.`}>LPB ini tidak bisa diajukan bayar. Buka rekaman CBD-nya lalu tekan Hubungkan LPB; bila tandanya salah, betulkan keterangan fakturnya di Accurate.</MessageStrip>}
                        {!terkunci && izinUbah && <MessageStrip tone="info" title="Hanya bisa dilihat.">{izinUbah}</MessageStrip>}
                        {galat && <MessageStrip tone="neg" title="Simpan terakhir ditolak.">{galat}</MessageStrip>}
                        {r.sumber === "accurate" && <p className="fi-small fi-subtle">Dibuat otomatis dari Faktur Pembelian Accurate{r.dilengkapi_at ? "; isian invoice dilengkapi dari unggahan" : ""}. Tanggal setor kosong = dokumen LPB belum disetor (belum bisa diajukan).</p>}
                        <KeyValues items={[
                            ["Tanggal · jatuh tempo di Accurate", `${tanggalTampil(r.tgl_win)} · ${tanggalTampil(r.tgl_jtempo_win || r.jt_win)}`],
                            ["Nilai di Accurate", r.nilai_win_display ? `Rp ${r.nilai_win_display}` : KOSONG],
                            ["Pengajuan · SPPD", [r.submission_id, r.sppd_no].filter(Boolean).join(" · ") || KOSONG],
                            ...(r.nomor_va ? [["No. VA tujuan", <span key="va" className="fi-mono">{r.nomor_va}</span>] as [string, ReactNode]] : []),
                            ["Pembayaran Pembelian", r.accurate_purchase_payment_number || KOSONG],
                        ]} />
                        <div className="fi-formgrid">
                            {ISIAN.filter((i) => ((i.key !== "tgl_setor" && i.key !== "tgl_terima_barang") || tipe === "LPB") && (tipe === "NON_LPB" || (i.key !== "jenis_dokumen" && i.key !== "nomor_dokumen") || nilaiAwal(r, i.key))).map((i) => {
                                const v = draf[i.key] ?? nilaiAwal(r, i.key);
                                const berubah = draf[i.key] !== undefined;
                                return (
                                    <FormField key={i.key} label={i.label} error={galatIsian(i.key, v)} help={berubah ? `Sebelumnya: ${(i.jenis === "tanggal" ? tanggalTampil(nilaiAwal(r, i.key)) : nilaiAwal(r, i.key)) || "(kosong)"}` : undefined}>
                                        {(a) => <input {...a} className="fi-input" type={i.jenis === "tanggal" ? "date" : "text"} inputMode={i.jenis === "angka" ? "decimal" : undefined}
                                            readOnly={!bisaUbah} aria-readonly={!bisaUbah || undefined} value={v} onChange={(e) => onUbah(i.key, e.target.value)} />}
                                    </FormField>
                                );
                            })}
                        </div>
                        {bisaUbah && <p className="fi-small fi-subtle">Perubahan langsung menjadi draf di halaman ini; simpan lewat tombol Simpan perubahan di bawah daftar.</p>}
                        {tipe === "LPB" && <BarangAccurate recordId={r.record_id} />}
                    </div>
                    <footer>
                        <Button variant="negative" icon={terkunci ? <Lock className="fi-icon" aria-hidden /> : <Trash2 className="fi-icon" aria-hidden />}
                            disabled={Boolean(alasanHapus)} disabledReason={alasanHapus} onClick={onHapus}>Hapus rekaman…</Button>
                        {/* Isian sudah masuk draf saat diketik; tombol ini hanya menutup (pola Draf, No 64). */}
                        <Button variant="primary" onClick={onClose}>{bisaUbah ? "Terapkan ke draf" : "Selesai"}</Button>
                    </footer>
                    {alasanHapus && <p className="fi-small fi-subtle" style={{ padding: "0 20px 12px" }}>Hapus tidak bisa dipakai: {alasanHapus}</p>}
                </>
            )}
        </Dialog>
    );
}

type BarisBarang = { kode: string; nama: string; jumlah: number; satuan: string; harga: number; diskonPersen: string; diskon: number; total: number; gudang: string };
type RincianAcc = { vendorName: string; noPemasok: string; keterangan: string; total: number; sisa: number; status: string; barang: BarisBarang[] };
const jumlahId = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 2 });

/** Tahap 2: barang Faktur Pembelian di Accurate, dibaca langsung saat rincian dibuka (GET /payments/lpb/rincian-accurate). */
function BarangAccurate({ recordId }: { recordId: string }) {
    const [load, muat] = useLoad(useCallback(() => baca(`/payments/lpb/rincian-accurate?record_id=${encodeURIComponent(recordId)}`,
        (d) => ("rincian" in d ? (d.rincian as RincianAcc | null) : undefined)), [recordId]));
    if (load.status === "memuat") return <Skeleton rows={3} label="Memuat barang dari Accurate" />;
    if (load.status === "galat") return <MessageStrip tone="neg" title="Barang dari Accurate belum bisa dibaca.">{load.error} <Button variant="tertiary" onClick={muat}>Coba lagi</Button></MessageStrip>;
    const d = load.data;
    if (!d) return <MessageStrip tone="warn" title="Faktur Pembelian ini tidak ditemukan di Accurate.">Periksa No. LPB; rincian barang hanya tersedia untuk LPB yang ada di Accurate.</MessageStrip>;
    return (
        <section aria-label="Faktur Pembelian di Accurate" className="grid gap-2">
            <KeyValues items={[
                ["Vendor Accurate", d.vendorName || KOSONG],
                ["No. pemasok", d.noPemasok || KOSONG],
                ["Status Accurate", d.status === "lunas" ? "Lunas" : `Belum lunas · sisa ${rupiah(d.sisa)}`],
                ...(d.keterangan ? [["Keterangan", d.keterangan] as [string, ReactNode]] : []),
            ]} />
            <ResponsiveTable<BarisBarang & { no: number }> title="Barang di Accurate" count={d.barang.length} rows={d.barang.map((b, i) => ({ ...b, no: i + 1 }))} rowKey={(b) => String(b.no)}
                columns={[
                    { key: "barang", header: "Barang", cell: (b) => <span className="grid"><span>{b.nama || KOSONG}</span><span className="fi-small fi-subtle fi-mono">{b.kode}</span></span> },
                    { key: "jumlah", header: "Jumlah", align: "end", cell: (b) => <span className="fi-tnum">{jumlahId(b.jumlah)} {b.satuan}</span> },
                    { key: "harga", header: "Harga", align: "end", secondary: true, cell: (b) => <span className="fi-tnum">{rupiah(b.harga)}</span> },
                    { key: "diskon", header: "Diskon", align: "end", secondary: true, cell: (b) => <span className="fi-tnum">{[b.diskonPersen && `${b.diskonPersen}%`, b.diskon ? rupiah(b.diskon) : ""].filter(Boolean).join(" · ") || KOSONG}</span> },
                    { key: "total", header: "Total", align: "end", cell: (b) => <span className="fi-tnum">{rupiah(b.total)}</span> },
                    { key: "gudang", header: "Gudang", secondary: true, cell: (b) => b.gudang || KOSONG },
                ]}
                empty={{ title: "Tanpa barang", message: "Faktur ini tidak punya baris barang di Accurate." }}
                mobileItem={(b) => <ListItem nama={b.nama || KOSONG} amount={rupiah(b.total)} title={b.kode || String(b.no)} meta={`${jumlahId(b.jumlah)} ${b.satuan} × ${rupiah(b.harga)}${b.gudang ? ` · ${b.gudang}` : ""}`} />}
                foot={{ label: "Total faktur (dibaca langsung dari Accurate)", cells: { total: <span className="fi-tnum">{rupiah(d.total)}</span> } }} />
        </section>
    );
}

/** Hapus satu rekaman tanpa kunci (rekaman draf = belum diajukan). Server menolak 409 bila sementara itu terkunci. */
export function DialogHapus({ baris, onClose, kunci, onSelesai, onTidakPasti }: {
    baris: Baris | null; onClose: () => void; kunci?: string; onSelesai: Selesai; onTidakPasti: () => void;
}) {
    const [belumPasti, setBelumPasti] = useState(false);
    const tutup = () => { setBelumPasti(false); onClose(); };
    const r = baris;
    async function hapus() {
        if (!r) return;
        const res = await tulis("/payments/delete", { record_ids: [r.record_id] });
        if (res.ok) {
            const n = Number(res.data.deleted ?? 0);
            setBelumPasti(false);
            onSelesai({ pesan: n ? `${nama(r)} dihapus.` : `${nama(r)} sudah tidak ada di server.` });
            return;
        }
        if (res.tidakPasti) { setBelumPasti(true); onTidakPasti(); }
        throw new Error(res.error);
    }
    return (
        <ConfirmDialog alasanTerlihat open={Boolean(r)} onClose={tutup} title="Hapus 1 rekaman draf?" tag="Hapus rekaman" tone="negative" confirmLabel="Hapus"
            confirmDisabled={kunci ?? (belumPasti ? KUNCI_PASTI : r?.locked_reason ? `Terkunci: ${r.locked_reason}` : undefined)} onConfirm={hapus}
            facts={r ? [
                ["Dihapus", `${nama(r)} · ${r.principle || KOSONG} · ${Number.isNaN(angka(r.nilai_invoice)) ? String(r.nilai_invoice) : rupiah(angka(r.nilai_invoice))} · ${STATUS_REKAMAN[statusRekaman(r)].label}`],
                ["Tidak bisa dihapus", "Rekaman yang sudah diajukan, ditransfer, atau terposting."],
                ["Akibat", "Permanen; rekaman hilang dari daftar dan tidak bisa diajukan."],
                ["Alasan", "Tidak diminta dan tidak dicatat."],
            ] : undefined} />
    );
}
