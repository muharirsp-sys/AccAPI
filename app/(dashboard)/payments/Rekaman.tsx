/*
 * Tujuan: Layar "Rekaman pembayaran" (Fiori S6a, it08 List Report): dibuka dengan yang perlu dikerjakan saja, urut jatuh tempo; empat kotak
 *   kelompok status sekaligus saringan (lib/payments-daftar), FilterBar (cari, principal, status, tipe, rentang Tanggal aktual & Tanggal bayar pabrik = `actual_date` / `tgl_pembayaran`; disaring di klien karena /payments/data memuat semua),
 *   tabel 8 kolom dengan kunci per baris dari server (`locked_reason`), pilihan HANYA di layar (tidak disimpan, tidak menyeberangi
 *   saringan, hanya baris Siap diajukan), draf isian per rekaman yang disimpan SATU PERMINTAAN PER REKAMAN (hasil per baris; kaki
 *   menyebut nilai lama → baru, audit desain 001 No 64 pola Draf), lalu Buat keranjang. Pengganti grid 18 kolom + "Hapus Ceklis" +
 *   "Clear Semua" di page.tsx lama. Pendamping (lib/payments-supervisor): kelompok principal + tanggal bayar pabrik siap → 1-klik pilih,
 *   kurang 1 isian → buka rincian, selisih dengan Accurate → sorot, invoice kembar berisiko (faktur ganda → sorot; nilai invoice = total / jauh dari nilai Accurate → buka rincian; teks bukan nomor dan invoice dipecah ke beberapa LPB diam) (saringan "Saran", bisa dihapus).
 *   Peringatan pendamping diringkas satu baris yang bisa dibuka; batang bawah muncul hanya bila ada pilihan atau draf.
 * Caller: app/(dashboard)/payments/page.tsx (prop permKeys).
 * Dependensi: ./bersama (baca, tulis, RangkaPembayaran, Pendamping), ./RekamanDialog (dialog unggah/manual/keranjang/rincian/hapus),
 *   components/fiori/*, lib/payments-ui, lib/payments-daftar, lib/payments-supervisor, lib/promo-ui (rupiah), lib/tampil (KOSONG), next/navigation.
 * Main Functions: Rekaman (default), simpanDraf.
 * Side Effects: GET /payments/data; POST /payments/update per rekaman berubah (izin payments.update); POST /payments/lpb/status-accurate
 *   (Muat ulang status Accurate, payments.edit: LPB lunas di Accurate terkunci, yang sudah diajukan ditutup). Dialog: upload, manual/add,
 *   cart/create, delete (lihat RekamanDialog). beforeunload selama ada draf.
 *
 * Kenapa per rekaman: /payments/update menolak SEMUA item bila satu saja salah (angka AM-044, kunci BL-05 409). Spesifikasi it08
 * "baris lain tersimpan" hanya bisa dipenuhi tanpa mengubah server dengan mengirim tiap rekaman sebagai permintaan sendiri.
 * Centang `ajukan` lama TIDAK dikirim lagi: pilihan bukan data (A4-#32) — record_ids keranjang diambil dari layar.
 */
"use client";

import { Fragment, useCallback, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { BadgeCheck, Download, Lock, Plus, RefreshCw, ShoppingCart, Upload } from "lucide-react";
import { Button, FooterToolbar, ListItem, MessageStrip, ResponsiveTable, StatusBadge, type Column } from "@/components/fiori/core";
import { ConfirmDialog, FilterBar, FormField, useLoad, useUnsavedGuard } from "@/components/fiori/interactive";
import {
    ISIAN, LABEL_TIPE, STATUS_REKAMAN, alasanHubungkanCbd, angka, bisaDiajukan, dalamRentang, galatIsian, hariIniWita, izinPembayaran, kurangLengkap, labelTipe, nilaiAwal, statusRekaman, tanggalTampil, tipeRekaman,
    type Draf, type Isian, type Rekaman as Baris, type SinkronAccurate, type StatusRekaman,
} from "@/lib/payments-ui";
import { KELOMPOK_REKAMAN, jatuhTempo, kelompokDari, lolosStatus, rincianKelompok, urutKerja, type KelompokRekaman, type SaringStatus } from "@/lib/payments-daftar";
import { saranRekaman, type Aksi, type Saran } from "@/lib/payments-supervisor";
import { rupiah } from "@/lib/promo-ui";
import { KOSONG as NILAI_KOSONG } from "@/lib/tampil";
import { BELUM_PASTI, Pendamping, RangkaPembayaran, baca, tulis, unduhUrl } from "./bersama";
import { DialogHubungkanCbd } from "./HubungkanCbd";
import { DialogHapus, DialogKeranjang, DialogManual, DialogUnggah, RincianRekaman } from "./RekamanDialog";

const KOSONG: ReadonlySet<string> = new Set();
const PAGE = 50;
const KELOMPOK = Object.keys(KELOMPOK_REKAMAN) as KelompokRekaman[];
const labelSaring = (s: SaringStatus) => s === "semua" ? "Semua status" : s && s in KELOMPOK_REKAMAN ? KELOMPOK_REKAMAN[s as KelompokRekaman].label : s ? STATUS_REKAMAN[s as StatusRekaman].label : "Perlu dikerjakan";
const nama = (r: Baris) => r.no_lpb || r.record_id;
const TANPA_RENTANG = { dari: "", sampai: "" };
type Rentang = typeof TANPA_RENTANG;
const aktif = (x: Rentang) => Boolean(x.dari || x.sampai);
const labelRentang = (x: Rentang) => x.dari && x.sampai ? `${tanggalTampil(x.dari)}–${tanggalTampil(x.sampai)}` : x.dari ? `sejak ${tanggalTampil(x.dari)}` : `s.d. ${tanggalTampil(x.sampai)}`;
const galatRentang = (x: Rentang) => (x.dari && x.sampai && x.dari > x.sampai ? "Tanggal akhir lebih awal dari tanggal awal." : undefined);
const nomorBayar = (r: Baris) => [r.sppd_no, r.accurate_purchase_payment_number].filter(Boolean).join(" · ");
const dokumen = (r: Baris) => (tipeRekaman(r) === "NON_LPB" ? [r.nomor_dokumen, r.jenis_dokumen].filter(Boolean).join(" · ") : r.invoice_no || r.invoice || "");

export default function Rekaman({ permKeys }: { permKeys: string[] }) {
    const router = useRouter();
    const izin = izinPembayaran(permKeys);
    const [load, muat] = useLoad(useCallback(() => baca("/payments/data", (d) => (Array.isArray(d.data)
        ? { rows: d.data as Baris[], sinkron: (d.status_accurate && typeof d.status_accurate === "object" ? d.status_accurate : null) as SinkronAccurate | null,
            dicek: (d.saran_dicek && typeof d.saran_dicek === "object" ? d.saran_dicek : {}) as Record<string, string> }
        : undefined)), []));
    const rows = useMemo(() => load.data?.rows ?? [], [load.data]);
    const sinkron = load.data?.sinkron ?? null;
    const byId = useMemo(() => new Map(rows.map((r) => [r.record_id, r])), [rows]);

    // Saringan
    const [saring, setSaring] = useState<SaringStatus>(null);
    const [cari, setCari] = useState("");
    const [principal, setPrincipal] = useState("");
    const [tipe, setTipe] = useState("");
    // Rentang tanggal: Tanggal aktual = actual_date (kolom Excel "Actual Date"); Tanggal bayar pabrik = tgl_pembayaran (kolom Excel "Tgl Pembayaran").
    const [actual, setActual] = useState<Rentang>(TANPA_RENTANG);
    const [bayar, setBayar] = useState<Rentang>(TANPA_RENTANG);
    const [bukaTanggal, setBukaTanggal] = useState(false);
    const [hal, setHal] = useState(1);
    // Saringan dari Pendamping: tepat baris yang disarankan (menggantikan saringan lain sampai chip-nya dihapus).
    const [fokus, setFokus] = useState<ReadonlySet<string> | null>(null);
    const principals = useMemo(() => [...new Set(rows.map((r) => (r.principle ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "id")), [rows]);
    const q = cari.trim().toLowerCase();
    const tersaring = useMemo(() => rows.filter((r) => (fokus ? fokus.has(r.record_id) : true) &&
        (!q || [r.no_lpb, r.record_id, r.invoice_no, r.nomor_dokumen, r.principle].some((v) => String(v ?? "").toLowerCase().includes(q)))
        && (!principal || (r.principle ?? "").trim() === principal)
        && (!tipe || tipeRekaman(r) === tipe)
        && dalamRentang(r.actual_date, actual) && dalamRentang(r.tgl_pembayaran, bayar)), [rows, q, principal, tipe, actual, bayar, fokus]);
    const mencari = Boolean(q || fokus || aktif(actual) || aktif(bayar));
    const jumlahStatus = useMemo(() => {
        const n: Record<StatusRekaman, number> = { setor: 0, cbd_lepas: 0, draf: 0, siap: 0, diajukan: 0, ulang: 0, transfer: 0, cbd: 0, lunas: 0 };
        for (const r of tersaring) n[statusRekaman(r)] += 1;
        return n;
    }, [tersaring]);
    // Penanda baris baru setelah unggah/tambah manual: id yang belum ada sebelum aksi.
    const [sebelum, setSebelum] = useState<ReadonlySet<string> | null>(null);
    const baru = useMemo(() => (sebelum && load.status === "siap" ? new Set(rows.map((r) => r.record_id).filter((id) => !sebelum.has(id))) : KOSONG), [sebelum, rows, load.status]);
    const terlihat = useMemo(() => urutKerja(tersaring.filter((r) => (saring === null && baru.has(r.record_id)) || lolosStatus(statusRekaman(r), saring, mencari)), baru), [tersaring, saring, mencari, baru]);
    const nHal = Math.max(1, Math.ceil(terlihat.length / PAGE));
    const halAktif = Math.min(hal, nHal);
    const barisHal = terlihat.slice((halAktif - 1) * PAGE, halAktif * PAGE);
    const ubahSaring = (f: () => void) => { f(); setHal(1); };
    const hapusSaringan = () => ubahSaring(() => { setSaring(null); setCari(""); setPrincipal(""); setTipe(""); setActual(TANPA_RENTANG); setBayar(TANPA_RENTANG); setFokus(null); });

    // Draf isian (per rekaman) + hasil simpan per baris
    const [draf, setDraf] = useState<Draf>({});
    const [galatBaris, setGalatBaris] = useState<Record<string, string>>({});
    const [ringkasSimpan, setRingkasSimpan] = useState<{ tone: "pos" | "neg" | "warn"; judul: string; isi?: string } | null>(null);
    const [menyimpan, setMenyimpan] = useState(false);
    // Jawaban tidak pasti → tulis dikunci sampai data selesai dimuat ulang (versi data berubah).
    const [kunciPada, setKunciPada] = useState<typeof load.data | null>(null);
    const nIsian = Object.values(draf).reduce((a, d) => a + Object.keys(d).length, 0);
    const idDraf = Object.keys(draf).filter((id) => Object.keys(draf[id]).length > 0);
    useUnsavedGuard(nIsian > 0);

    const ubahIsian = (id: string, k: Isian, v: string) => setDraf((prev) => {
        const r = byId.get(id);
        const satu = { ...(prev[id] ?? {}) };
        if (r && v === nilaiAwal(r, k)) delete satu[k]; else satu[k] = v;
        const next = { ...prev, [id]: satu };
        if (Object.keys(satu).length === 0) delete next[id];
        return next;
    });

    // Pilihan = layar saja: hanya baris yang terlihat (lolos saringan), Siap diajukan, tanpa draf isian.
    const [pilihan, setPilihan] = useState<ReadonlySet<string>>(KOSONG);
    const bolehPilih = (r: Baris) => bisaDiajukan(r) && !draf[r.record_id];
    const dipilih = terlihat.filter((r) => pilihan.has(r.record_id) && bolehPilih(r));
    // Baris yang terkunci sesudah dipilih (mis. ternyata lunas di Accurate) tidak tampil tercentang.
    const pilihanSah: ReadonlySet<string> = new Set([...pilihan].filter((id) => { const r = byId.get(id); return r ? bolehPilih(r) : false; }));
    const total = dipilih.reduce((a, r) => a + (angka(r.nilai_invoice) || 0), 0);

    const [pesan, setPesan] = useState<string | null>(null);

    const terkunci = kunciPada !== null && kunciPada === load.data;
    const kunciTulis = load.status === "galat" ? "Data gagal dimuat ulang. Muat ulang dulu sebelum menyimpan."
        : load.status === "memuat" ? "Data sedang dimuat."
            : terkunci ? "Hasil simpan terakhir belum pasti. Tunggu data selesai dimuat ulang." : undefined;

    const [dialog, setDialog] = useState<null | "unggah" | "manual" | "keranjang">(null);
    const [rincian, setRincian] = useState<string | null>(null);

    const dicek = load.data?.dicek;
    const saran = useMemo(() => (load.status === "siap" ? saranRekaman(rows, pilihan, dicek) : []), [load.status, rows, pilihan, dicek]);
    // Peringatan yang sudah diperiksa admin (mis. invoice kembar yang ternyata bukan ganda): disimpan di server dengan sidik datanya.
    const [tandai, setTandai] = useState<Saran | null>(null);
    const [catatanDicek, setCatatanDicek] = useState("");
    async function simpanDicek() {
        if (!tandai?.dicek) return;
        const res = await tulis("/payments/saran/dicek", { ...tandai.dicek, catatan: catatanDicek.trim() });
        if (!res.ok) throw new Error(res.error);
        setTandai(null);
        setCatatanDicek("");
        setPesan("Peringatan ditandai sudah dicek; muncul lagi bila datanya berubah.");
        muat();
    }
    /** 1-klik: sorot/pilih = saringan "Saran" tepat ke baris itu (saringan lain dilepas supaya tidak ada yang tersembunyi). */
    const onAksi = (a: Aksi) => {
        if (a.jenis === "buka") { setRincian(a.id); return; }
        if (a.jenis !== "pilih" && a.jenis !== "sorot") return;
        hapusSaringan();
        setFokus(new Set(a.ids));
        if (a.jenis === "pilih") setPilihan(new Set(a.ids.filter((id) => { const r = byId.get(id); return r ? bolehPilih(r) : false; })));
    };
    const [hapus, setHapus] = useState<string | null>(null);
    // Owner 16 Des 2026: CBD yang sedang dihubungkan ke LPB-nya (dibuka dari rincian rekaman CBD).
    const [hubung, setHubung] = useState<{ submissionId: string; principle: string } | null>(null);

    // Segarkan status lunas Accurate (semua faktur pembelian; bisa ±1–2 menit). Aman diulang: penutupan hanya sekali per rekaman.
    const [segar, setSegar] = useState<{ jalan: boolean; hasil?: { tone: "pos" | "neg" | "warn"; judul: string; isi?: string } }>({ jalan: false });
    async function segarkanAccurate() {
        setSegar({ jalan: true });
        const res = await tulis("/payments/lpb/status-accurate", {});
        if (res.ok) {
            const d = res.data as Record<string, unknown>;
            const n = (k: string) => Number(d[k] ?? 0).toLocaleString("id-ID");
            setSegar({ jalan: false, hasil: { tone: "pos", judul: `Status Accurate dimuat ulang: ${n("faktur")} faktur pembelian, ${n("lunas")} lunas.`,
                isi: `${n("dibuat")} LPB baru dari Accurate menunggu konfirmasi disetor. ${n("ditutup")} rekaman yang sudah diajukan tetapi lunas di Accurate ditutup menjadi Sudah transfer.${d.catatan ? ` ${String(d.catatan)}` : ""}` } });
        } else {
            setSegar({ jalan: false, hasil: res.tidakPasti
                ? { tone: "warn", judul: "Hasil muat ulang status Accurate belum pasti.", isi: "Data dimuat ulang. Bila jumlahnya belum berubah, tekan Muat ulang status Accurate lagi (aman diulang)." }
                : { tone: "neg", judul: "Status Accurate belum bisa dimuat ulang.", isi: res.error } });
        }
        muat();
    }
    const alasanSegar = izin.segarkanAccurate ?? (segar.jalan ? "Status Accurate sedang dimuat ulang." : undefined);

    // Tahap 2: konfirmasi dokumen LPB sudah disetor = Tanggal setor hari ini (WITA); tanggal lain lewat rincian rekaman.
    const [menyetor, setMenyetor] = useState<string | null>(null);
    async function konfirmasiSetor(r: Baris) {
        setMenyetor(r.record_id);
        const res = await tulis("/payments/update", { items: [{ record_id: r.record_id, source_updated_at: r.updated_at ?? "", tgl_setor: hariIniWita() }] });
        setMenyetor(null);
        if (res.ok) { setGalatBaris((g) => { const n = { ...g }; delete n[r.record_id]; return n; }); setPesan(`${nama(r)} dikonfirmasi disetor ${tanggalTampil(hariIniWita())}.`); muat(); return; }
        if (res.tidakPasti) { setKunciPada(load.data ?? null); muat(); }
        setGalatBaris((g) => ({ ...g, [r.record_id]: res.error }));
    }
    const alasanSetor = izin.ubah ?? kunciTulis;

    function setelahTulis(p: { pesan?: string; tandaiBaru?: boolean; tidakPasti?: boolean }) {
        if (p.tandaiBaru) setSebelum(new Set(rows.map((r) => r.record_id)));
        if (p.tidakPasti) setKunciPada(load.data ?? null);
        if (p.pesan) setPesan(p.pesan);
        muat();
    }

    /** Simpan draf: satu POST /payments/update per rekaman, berurutan; berhenti pada jawaban tidak pasti. */
    async function simpanDraf() {
        if (menyimpan) return;
        setMenyimpan(true);
        setRingkasSimpan(null);
        const ids = idDraf.filter((id) => byId.has(id));
        const gagal: Record<string, string> = {};
        const sukses: string[] = [];
        let tidakPasti = false;
        for (const id of ids) {
            const r = byId.get(id)!;
            const isi = draf[id];
            const item: Record<string, unknown> = { record_id: id, source_updated_at: r.updated_at ?? "" };
            for (const [k, v] of Object.entries(isi)) item[k] = k === "nilai_invoice" ? String(v).trim() : v;
            const res = await tulis("/payments/update", { items: [item] });
            if (res.ok) { sukses.push(id); continue; }
            if (res.tidakPasti) { tidakPasti = true; gagal[id] = "Hasil simpan belum pasti; periksa nilainya setelah dimuat ulang."; break; }
            gagal[id] = res.error;
        }
        setDraf((prev) => { const next = { ...prev }; for (const id of sukses) delete next[id]; return next; });
        setGalatBaris(gagal);
        const nGagal = Object.keys(gagal).length;
        const contoh = Object.entries(gagal).slice(0, 3).map(([id, e]) => `${nama(byId.get(id)!)}: ${e}`).join(" · ");
        if (tidakPasti) setRingkasSimpan({ tone: "warn", judul: `${sukses.length} dari ${ids.length} rekaman tersimpan; hasil sisanya belum pasti.`, isi: `${BELUM_PASTI} ${contoh}` });
        else if (nGagal) setRingkasSimpan({ tone: "neg", judul: `${sukses.length} dari ${ids.length} rekaman tersimpan.`, isi: `${nGagal} ditolak: ${contoh}. Isian yang ditolak tetap di layar; perbaiki lalu simpan lagi. Perubahan lain sudah tersimpan.` });
        else setRingkasSimpan({ tone: "pos", judul: `${sukses.length} rekaman tersimpan.` });
        if (tidakPasti) setKunciPada(load.data ?? null);
        setMenyimpan(false);
        muat();
    }

    const galatDraf = idDraf.flatMap((id) => Object.entries(draf[id]).map(([k, v]) => galatIsian(k as Isian, v ?? "")).filter(Boolean));
    const alasanSimpan = izin.ubah ?? kunciTulis ?? (galatDraf.length ? "Perbaiki isian yang bukan angka dulu." : undefined);
    const alasanKeranjang = izin.keranjang ?? kunciTulis ?? (nIsian ? "Simpan atau batalkan perubahan isian dulu." : dipilih.length === 0 ? "Pilih baris berstatus Siap diajukan." : undefined);

    const statusSel = (r: Baris): ReactNode => {
        const st = STATUS_REKAMAN[statusRekaman(r)];
        const kurang = statusRekaman(r) === "draf" ? kurangLengkap(r) : [];
        return (
            <span className="grid gap-1 justify-items-start">
                <StatusBadge tone={st.tone}>{st.label}</StatusBadge>
                {baru.has(r.record_id) && <StatusBadge tone="info">Baru</StatusBadge>}
                {draf[r.record_id] && <span className="fi-draft">Diubah, belum disimpan</span>}
                {nomorBayar(r) ? <span className="fi-codes">{nomorBayar(r)}</span>
                    : statusRekaman(r) === "lunas" && r.accurate_lunas_tanggal && <span className="fi-small fi-subtle">{tanggalTampil(r.accurate_lunas_tanggal)}</span>}
                {kurang.length > 0 && <span className="fi-small fi-subtle">Kurang: {kurang.join(", ")}</span>}
                {statusRekaman(r) === "setor" && !draf[r.record_id] && (
                    <Button variant="tertiary" busy={menyetor === r.record_id} disabled={Boolean(alasanSetor) || menyetor !== null} disabledReason={alasanSetor}
                        aria-label={`Konfirmasi ${nama(r)} sudah disetor`} onClick={() => konfirmasiSetor(r)}>Konfirmasi disetor</Button>
                )}
                {statusRekaman(r) === "cbd_lepas" && <span className="fi-small fi-subtle">{r.accurate_cbd} di Accurate</span>}
                {/* Yang selesai cukup labelnya dan nomor atau tanggal lunasnya; alasan kunci lengkapnya ada di rincian. */}
                {r.locked_reason && kelompokDari(statusRekaman(r)) !== "selesai" && <span className="fi-small fi-subtle"><Lock className="fi-icon" aria-hidden /> Terkunci: {r.locked_reason}</span>}
                {galatBaris[r.record_id] && <span className="fi-msg" role="alert">Ditolak: {galatBaris[r.record_id]}</span>}
            </span>
        );
    };
    const tampil = (r: Baris, k: Isian) => draf[r.record_id]?.[k] ?? nilaiAwal(r, k);
    const nilaiTampil = (r: Baris) => {
        const v = tampil(r, "nilai_invoice");
        const n = angka(v);
        return v.trim() === "" ? NILAI_KOSONG : Number.isNaN(n) ? <span className="fi-why">{v}</span> : rupiah(n);
    };
    const selisih = (r: Baris) => {
        const win = typeof r.nilai_win === "number" ? r.nilai_win : angka(r.nilai_win_display ?? r.nilai_win);
        const inv = angka(tampil(r, "nilai_invoice"));
        if (!tampil(r, "nilai_invoice").trim() || Number.isNaN(inv) || Number.isNaN(win)) return NILAI_KOSONG;
        return rupiah(win - inv);
    };
    // Kaki pola Draf (No 64): perubahan pertama ditulis nilai lama → baru; sisanya dihitung.
    const tampilIsian = (k: Isian, v: string) => {
        if (!v.trim()) return "(kosong)";
        const jenis = ISIAN.find((i) => i.key === k)?.jenis;
        if (jenis === "tanggal") return tanggalTampil(v);
        const n = angka(v);
        return jenis === "angka" && !Number.isNaN(n) ? rupiah(n) : v;
    };
    const perubahan = idDraf.flatMap((id) => Object.entries(draf[id]).map(([k, v]) => ({ id, k: k as Isian, v: v ?? "" })));
    const contohUbah = (() => {
        const p = perubahan[0];
        const r = p && byId.get(p.id);
        if (!p || !r) return "";
        const label = ISIAN.find((i) => i.key === p.k)?.label ?? p.k;
        return `${nama(r)} · ${label}: ${tampilIsian(p.k, nilaiAwal(r, p.k))} → ${tampilIsian(p.k, p.v)}${perubahan.length > 1 ? ` · +${perubahan.length - 1} lainnya` : ""}`;
    })();

    /** Isian draf dulu; jatuh tempo dari Accurate disebut sumbernya karena belum menjadi isian invoice. */
    const tempo = (r: Baris) => {
        const isian = tampil(r, "jt_invoice"), acc = jatuhTempo(r);
        return isian ? tanggalTampil(isian) : acc.dariAccurate && acc.tanggal ? `${tanggalTampil(acc.tanggal)} (dari Accurate)` : "";
    };
    const kolom: Column<Baris>[] = [
        { key: "rekaman", header: "Rekaman", cell: (r) => (
            <span className="grid">
                <button type="button" className="fi-btn fi-btn--tertiary fi-mono" style={{ justifySelf: "start", paddingInline: 0 }} onClick={() => setRincian(r.record_id)} aria-label={`Buka rincian ${nama(r)}`}>{nama(r)}</button>
                <span className="fi-small fi-subtle">{LABEL_TIPE[tipeRekaman(r)]}{r.sumber === "accurate" ? " · dari Accurate" : ""}</span>
            </span>
        ) },
        { key: "principal", header: "Principal", cell: (r) => tampil(r, "principle") || NILAI_KOSONG },
        { key: "invoice", header: "Invoice", cell: (r) => (tipeRekaman(r) === "NON_LPB" ? [tampil(r, "nomor_dokumen"), tampil(r, "jenis_dokumen")].filter(Boolean).join(" · ") : tampil(r, "invoice_no")) || NILAI_KOSONG },
        // Saringan tanggal aktif → tanggal yang disaring ikut tampil (teks sebaris, juga di pop-in sempit) agar hasilnya bisa diperiksa.
        { key: "tanggal", header: "Jatuh tempo", secondary: true, cell: (r) => {
            const lain = [tampil(r, "tgl_invoice") && `Invoice ${tanggalTampil(tampil(r, "tgl_invoice"))}`,
                aktif(actual) && `Tanggal aktual ${tanggalTampil(r.actual_date)}`, aktif(bayar) && `Tanggal bayar pabrik ${tanggalTampil(r.tgl_pembayaran)}`].filter(Boolean) as string[];
            return <>{tempo(r) || NILAI_KOSONG}{lain.map((x) => <Fragment key={x}>{" "}<span className="fi-small fi-subtle" style={{ display: "inline-block", whiteSpace: "nowrap" }}>{x}</span></Fragment>)}</>;
        } },
        // Owner 14 Des 2026: tanggal terima barang sebagai kolom sendiri (hanya LPB; isian di rincian rekaman).
        { key: "terima", header: "Terima barang", secondary: true, cell: (r) => (tipeRekaman(r) === "LPB" ? tanggalTampil(tampil(r, "tgl_terima_barang")) : NILAI_KOSONG) },
        { key: "nilai", header: "Nilai invoice", align: "end", cell: (r) => <span className="fi-tnum">{nilaiTampil(r)}</span> },
        { key: "selisih", header: "Selisih Accurate", align: "end", secondary: true, cell: (r) => <span className="fi-tnum">{selisih(r)}</span> },
        { key: "status", header: "Status", cell: statusSel },
    ];

    // Daftar ponsel: kotak pilih dibungkus label fi-check (tinggi = --ctl-h, 44 px di layar sentuh) supaya mudah disentuh (No 48).
    const kotak = (r: Baris) => (
        <label className="fi-check" style={{ minWidth: "var(--ctl-h)", justifyContent: "center" }}>
            <input type="checkbox" aria-label={`Pilih ${nama(r)}`} checked={pilihan.has(r.record_id) && bolehPilih(r)} disabled={!bolehPilih(r)}
                onChange={() => setPilihan((prev) => { const n = new Set(prev); if (n.has(r.record_id)) n.delete(r.record_id); else n.add(r.record_id); return n; })} />
        </label>
    );

    const status = load.status;
    const chips = [
        ...(fokus ? [{ label: `Saran: ${fokus.size} rekaman`, onRemove: () => ubahSaring(() => setFokus(null)) }] : []),
        ...(saring ? [{ label: `Status: ${labelSaring(saring)}`, onRemove: () => ubahSaring(() => setSaring(null)) }] : []),
        ...(principal ? [{ label: `Principal: ${principal}`, onRemove: () => ubahSaring(() => setPrincipal("")) }] : []),
        ...(tipe ? [{ label: `Tipe: ${labelTipe(tipe)}`, onRemove: () => ubahSaring(() => setTipe("")) }] : []),
        ...(aktif(actual) ? [{ label: `Tanggal aktual: ${labelRentang(actual)}`, onRemove: () => ubahSaring(() => setActual(TANPA_RENTANG)) }] : []),
        ...(aktif(bayar) ? [{ label: `Tanggal bayar pabrik: ${labelRentang(bayar)}`, onRemove: () => ubahSaring(() => setBayar(TANPA_RENTANG)) }] : []),
    ];
    // Satu pasangan dari–sampai = satu sel saringan (.fi-fpair, 2 kolom) agar tidak terpisah baris. Sengaja TANPA min/max saling-
    // terkait: picker tidak mengunci tanggal di luar pasangannya, jadi rentang bisa dimajukan bebas; dari > sampai = galat di bawah.
    const isianRentang = (judul: string, x: Rentang, set: (v: Rentang) => void) => (
        <div className="fi-fpair" role="group" aria-label={judul}>
            <FormField label={`${judul} dari`}>
                {(a) => <input {...a} className="fi-input" type="date" value={x.dari} onChange={(e) => ubahSaring(() => set({ ...x, dari: e.target.value }))} />}
            </FormField>
            <FormField label={`${judul} sampai`} error={galatRentang(x)}>
                {(a) => <input {...a} className="fi-input" type="date" value={x.sampai} onChange={(e) => ubahSaring(() => set({ ...x, sampai: e.target.value }))} />}
            </FormField>
        </div>
    );

    return (
        <RangkaPembayaran halaman="rekaman" judul="Rekaman pembayaran" permKeys={permKeys}
            deskripsi="Tagihan principal dari LPB, CBD (bayar di muka), dan tagihan tanpa LPB. Centang yang siap diajukan, lalu buat keranjang untuk Finance."
            aksi={
                <>
                    {nIsian > 0 && <span className="fi-draft">Draf belum disimpan</span>}
                    <Button icon={<Upload className="fi-icon" aria-hidden />} disabled={Boolean(izin.unggah)} disabledReason={izin.unggah} onClick={() => setDialog("unggah")}>Unggah LPB</Button>
                    <Button icon={<Plus className="fi-icon" aria-hidden />} disabled={Boolean(izin.manual)} disabledReason={izin.manual} onClick={() => setDialog("manual")}>Tambah manual</Button>
                    {!izin.ekspor && <a className="fi-btn fi-btn--tertiary" href={unduhUrl("/payments/export")} target="_blank" rel="noopener noreferrer"><Download className="fi-icon" aria-hidden />Unduh cadangan</a>}
                    <Button icon={<BadgeCheck className="fi-icon" aria-hidden />} busy={segar.jalan} disabled={Boolean(alasanSegar)} disabledReason={alasanSegar} onClick={segarkanAccurate}>Muat ulang status Accurate</Button>
                    <Button variant="icon" aria-label="Muat ulang" icon={<RefreshCw className="fi-icon" aria-hidden />} busy={load.status === "memuat" && rows.length > 0} onClick={muat} />
                </>
            }
        >
            {(izin.unggah || izin.ubah || izin.keranjang) && (
                <MessageStrip tone="info" title="Sebagian tombol tidak bisa dipakai akun Anda.">
                    {[izin.ubah, izin.unggah, izin.keranjang].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(" ")}
                </MessageStrip>
            )}
            {status !== "galat" || rows.length > 0 ? (
                <div className="fi-kcards" data-empat role="group" aria-label="Filter status">
                    {KELOMPOK.map((k) => (
                        <button key={k} type="button" className="fi-kc" aria-pressed={saring === k} onClick={() => ubahSaring(() => setSaring(saring === k ? null : k))}>
                            <span>{KELOMPOK_REKAMAN[k].label}</span>
                            <b>{load.data === undefined ? NILAI_KOSONG : KELOMPOK_REKAMAN[k].isi.reduce((a, s) => a + jumlahStatus[s], 0).toLocaleString("id-ID")}</b>
                            <small>{load.data === undefined ? "" : rincianKelompok(k, jumlahStatus)}</small>
                        </button>
                    ))}
                </div>
            ) : null}
            {load.data !== undefined && (
                <p className="fi-small fi-subtle">
                    {sinkron?.at
                        ? `Status lunas Accurate terakhir dimuat ulang ${tanggalTampil(sinkron.at.slice(0, 10))} ${sinkron.at.slice(11, 16)} WITA${sinkron.by === "penjadwal" ? " (otomatis)" : ""}. LPB yang sudah lunas di Accurate tidak bisa diajukan; ini diperiksa lagi saat keranjang dibuat dan saat Ajukan.`
                        : "Status lunas Accurate belum pernah dimuat. LPB tetap diperiksa ke Accurate saat keranjang dibuat dan saat Ajukan."}
                </p>
            )}
            {segar.hasil && <MessageStrip tone={segar.hasil.tone} title={segar.hasil.judul} onClose={() => setSegar({ jalan: false })}>{segar.hasil.isi}</MessageStrip>}
            <Pendamping ringkas saran={saran} onAksi={onAksi} label="Saran untuk rekaman" onDicek={(s) => { setCatatanDicek(""); setTandai(s); }} alasanDicek={izin.ubah ?? kunciTulis} />
            <ConfirmDialog open={tandai !== null} onClose={() => setTandai(null)} tag="Saran" title="Tandai peringatan ini sudah dicek?"
                confirmLabel="Tandai sudah dicek" onConfirm={simpanDicek} confirmDisabled={izin.ubah ?? kunciTulis}
                facts={tandai ? [["Peringatan", tandai.judul], ["Berlaku", "Sampai rekaman atau nilainya berubah; dicatat atas nama Anda."]] : undefined}>
                <FormField label="Hasil pemeriksaan (catatan)" help="Mis. sudah dicek dokumen fisik: dua pengiriman berbeda, bukan faktur ganda.">
                    {(a) => <input {...a} className="fi-input" maxLength={300} value={catatanDicek} onChange={(e) => setCatatanDicek(e.target.value)} />}
                </FormField>
            </ConfirmDialog>
            {pesan && <MessageStrip tone="pos" title={pesan} onClose={() => setPesan(null)} />}
            {ringkasSimpan && <MessageStrip tone={ringkasSimpan.tone} title={ringkasSimpan.judul} onClose={() => setRingkasSimpan(null)}>{ringkasSimpan.isi}</MessageStrip>}
            <FilterBar title="Rekaman" activeCount={chips.length} chips={chips} onReset={hapusSaringan}
                search={
                    <FormField label="Cari">
                        {(a) => <input {...a} className="fi-input" type="search" placeholder="LPB, invoice, principal" value={cari} onChange={(e) => ubahSaring(() => setCari(e.target.value))} />}
                    </FormField>
                }
                fields={
                    <>
                        <FormField label="Principal">
                            {(a) => <select {...a} className="fi-input" value={principal} onChange={(e) => ubahSaring(() => setPrincipal(e.target.value))}>
                                <option value="">Semua principal</option>
                                {principals.map((p) => <option key={p} value={p}>{p}</option>)}
                            </select>}
                        </FormField>
                        <FormField label="Status">
                            {(a) => <select {...a} className="fi-input" value={saring ?? ""} onChange={(e) => ubahSaring(() => setSaring((e.target.value || null) as SaringStatus))}>
                                <option value="">Perlu dikerjakan</option><option value="semua">Semua status</option>
                                {KELOMPOK.map((k) => (
                                    <optgroup key={k} label={KELOMPOK_REKAMAN[k].label}>
                                        {KELOMPOK_REKAMAN[k].isi.length > 1 && <option value={k}>{KELOMPOK_REKAMAN[k].label} (semua)</option>}
                                        {KELOMPOK_REKAMAN[k].isi.map((s) => <option key={s} value={s}>{STATUS_REKAMAN[s].label}</option>)}
                                    </optgroup>
                                ))}
                            </select>}
                        </FormField>
                        <FormField label="Tipe">
                            {(a) => <select {...a} className="fi-input" value={tipe} onChange={(e) => ubahSaring(() => setTipe(e.target.value))}>
                                <option value="">Semua tipe</option>{Object.entries(LABEL_TIPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                            </select>}
                        </FormField>
                        {bukaTanggal || aktif(actual) || aktif(bayar)
                            ? <>{isianRentang("Tanggal aktual", actual, setActual)}{isianRentang("Tanggal bayar pabrik", bayar, setBayar)}</>
                            : <Button variant="tertiary" onClick={() => setBukaTanggal(true)}>Filter tanggal…</Button>}
                    </>
                }
            />
            {(aktif(actual) || aktif(bayar)) && (
                <p className="fi-small fi-subtle">
                    Filter tanggal aktif (tanggal batas ikut dihitung): baris tanpa {[aktif(actual) && "Tanggal aktual", aktif(bayar) && "Tanggal bayar pabrik"].filter(Boolean).join(" atau ")} disembunyikan.
                </p>
            )}
            <ResponsiveTable<Baris>
                title="Rekaman" count={terlihat.length} columns={kolom} rows={barisHal} rowKey={(r) => r.record_id} rowLabel={(r) => `Pilih ${nama(r)}`}
                status={status} error={load.error} onRetry={muat}
                selected={pilihanSah} onSelectedChange={setPilihan} selectableRow={bolehPilih}
                actions={nHal > 1 ? (
                    <div className="fi-btnrow" role="group" aria-label="Halaman tabel">
                        <span className="fi-small fi-subtle fi-tnum">{(halAktif - 1) * PAGE + 1}–{Math.min(halAktif * PAGE, terlihat.length)} dari {terlihat.length}</span>
                        <Button disabled={halAktif <= 1} onClick={() => setHal(halAktif - 1)}>Sebelumnya</Button>
                        <Button disabled={halAktif >= nHal} onClick={() => setHal(halAktif + 1)}>Berikutnya</Button>
                    </div>
                ) : undefined}
                empty={rows.length === 0
                    ? { title: "Belum ada rekaman pembayaran", message: "Unggah LPB dari template, atau tambah tagihan CBD atau tanpa LPB lewat Tambah manual." }
                    : chips.length === 0 && !q ? { title: "Tidak ada yang perlu dikerjakan", message: "Semua tagihan sudah diajukan atau selesai. Bukalah lewat kotak di atas bila ingin melihatnya." }
                        : { title: "Tidak ada rekaman untuk filter ini", message: `${rows.length} rekaman lain tidak tampil karena filter.`, action: <Button onClick={hapusSaringan}>Hapus filter</Button> }}
                mobileItem={(r) => (
                    <div className="fi-wl-row">
                        {bisaDiajukan(r) && kotak(r)}
                        <ListItem doc={nama(r)} amount={nilaiTampil(r)} title={`${tampil(r, "principle") || NILAI_KOSONG} · ${dokumen(r) || "invoice kosong"}`}
                            meta={r.locked_reason ? `Terkunci: ${r.locked_reason}` : galatBaris[r.record_id] ? `Ditolak: ${galatBaris[r.record_id]}` : draf[r.record_id] ? "Diubah, belum disimpan"
                                : [tempo(r) ? `Jatuh tempo ${tempo(r)}` : r.tgl_invoice && `Invoice ${tanggalTampil(r.tgl_invoice)}`, aktif(actual) && `Tanggal aktual ${tanggalTampil(r.actual_date)}`, aktif(bayar) && `Tanggal bayar pabrik ${tanggalTampil(r.tgl_pembayaran)}`].filter(Boolean).join(" · ")}
                            badge={<StatusBadge tone={STATUS_REKAMAN[statusRekaman(r)].tone}>{STATUS_REKAMAN[statusRekaman(r)].label}</StatusBadge>}
                            onClick={() => setRincian(r.record_id)} />
                    </div>
                )}
            />
            {nIsian > 0 && <p className="fi-small fi-subtle">Tiap rekaman disimpan satu per satu; isian yang ditolak tetap di layar.</p>}
            {pilihanSah.size > 0 && <p className="fi-small fi-subtle">Pilih semua hanya memilih baris Siap diajukan di halaman ini.{dipilih.length < pilihanSah.size ? ` ${pilihanSah.size - dipilih.length} pilihan lain tidak ikut karena tidak tampil di filter ini.` : ""}</p>}

            {nIsian > 0 ? (
                <FooterToolbar message={alasanSimpan ? <span className="fi-why">{alasanSimpan}</span> : `${nIsian} isian di ${idDraf.length} rekaman belum disimpan. ${contohUbah}`}>
                    <Button variant="tertiary" disabled={menyimpan} onClick={() => { setDraf({}); setGalatBaris({}); }}>Batalkan perubahan</Button>
                    <Button variant="primary" busy={menyimpan} disabled={Boolean(alasanSimpan)} disabledReason={alasanSimpan} onClick={simpanDraf}>Simpan {nIsian} perubahan</Button>
                </FooterToolbar>
            ) : dipilih.length > 0 && (
                <FooterToolbar message={<span className="fi-sum"><b>{dipilih.length} dipilih</b> · {rupiah(total)}{alasanKeranjang && <span className="fi-why"> · {alasanKeranjang}</span>}</span>}>
                    <Button variant="tertiary" onClick={() => setPilihan(KOSONG)}>Kosongkan pilihan</Button>
                    <Button variant="primary" icon={<ShoppingCart className="fi-icon" aria-hidden />} disabled={Boolean(alasanKeranjang)} disabledReason={alasanKeranjang} onClick={() => setDialog("keranjang")}>
                        Buat keranjang…
                    </Button>
                </FooterToolbar>
            )}

            <DialogUnggah open={dialog === "unggah"} onClose={() => setDialog(null)} izin={izin.unggah} kunci={kunciTulis}
                onSelesai={(p) => { setDialog(null); setelahTulis({ ...p, tandaiBaru: true }); }} onTidakPasti={() => setelahTulis({ tidakPasti: true })} />
            <DialogManual open={dialog === "manual"} onClose={() => setDialog(null)} izin={izin.manual} kunci={kunciTulis}
                onSelesai={(p) => { setDialog(null); setelahTulis({ ...p, tandaiBaru: true }); }} onTidakPasti={() => setelahTulis({ tidakPasti: true })} />
            <DialogKeranjang open={dialog === "keranjang"} onClose={() => setDialog(null)} dipilih={dipilih} total={total} alasan={alasanKeranjang}
                onSelesai={(draftId) => router.push(`/payments/cart/${encodeURIComponent(draftId)}`)} onTidakPasti={() => setelahTulis({ tidakPasti: true })} onDitolak={muat} />
            <RincianRekaman baris={rincian ? byId.get(rincian) ?? null : null} onClose={() => setRincian(null)} draf={rincian ? draf[rincian] ?? {} : {}}
                galat={rincian ? galatBaris[rincian] : undefined} izinUbah={izin.ubah ?? kunciTulis} izinHapus={izin.hapus ?? kunciTulis}
                izinHubungkan={alasanHubungkanCbd(permKeys) ?? kunciTulis}
                onUbah={(k, v) => rincian && ubahIsian(rincian, k, v)} onHapus={() => { setHapus(rincian); setRincian(null); }}
                onHubungkan={() => { const r = rincian ? byId.get(rincian) : undefined; if (r) setHubung({ submissionId: r.submission_id ?? "", principle: r.principle ?? "" }); setRincian(null); }} />
            {hubung && <DialogHubungkanCbd {...hubung} alasan={alasanHubungkanCbd(permKeys)} onClose={() => setHubung(null)}
                onSelesai={(pesan, tidakPasti) => { setHubung(null); if (tidakPasti) setRingkasSimpan({ tone: "warn", judul: "Hubungan CBD belum pasti tersimpan.", isi: pesan }); setelahTulis(tidakPasti ? { tidakPasti } : { pesan }); }} />}
            <DialogHapus baris={hapus ? byId.get(hapus) ?? null : null} onClose={() => setHapus(null)} kunci={izin.hapus ?? kunciTulis}
                onSelesai={(p) => { setHapus(null); setDraf((prev) => { const n = { ...prev }; if (hapus) delete n[hapus]; return n; }); setelahTulis(p); }}
                onTidakPasti={() => setelahTulis({ tidakPasti: true })} />
        </RangkaPembayaran>
    );
}
