/*
 * Tujuan: Kunjungan LUAR RUTE di layar salesman (FK-MSM2, owner 12 Okt 2026): (1) TambahLuarRute di Rute hari ini — cari pelanggan cabang
 *   salesman (pemilih O2: jeda 300 ms, minimal 2 huruf, permintaan lama dibatalkan) lalu tambahkan ke kunjungan HARI INI; toko yang sudah
 *   di rute tidak bisa ditambah ganda. Owner 29 Des 2026: toko yang baru terdaftar di divisi lain cukup diketik kodenya (TokoDivisiLain). (2) KonfirmasiLuarRute di Laporan kunjungan — per toko luar rute yang DIKUNJUNGI: masuk JKS (hari +
 *   minggu, lewat dialog konfirmasi karena menulis data induk JKS) / jangan masukkan JKS / biarkan "nanti" (tetap menunggu; laporan tetap bisa dikirim);
 *   peringatan bila toko ada di JKS salesman lain.
 *   (3) BatalkanLuarRute di kartu toko Rute hari ini (owner 13 Okt): kunjungan salah tambah dibatalkan (batal lunak di server).
 * Caller: ./TabAo.tsx (TambahLuarRute, BatalkanLuarRute), ./TabLaporan.tsx (KonfirmasiLuarRute).
 * Dependensi: components/order/PemilihPelanggan (GET /api/customers/search), POST/GET /api/form-kontrol/luar-rute(+/konfirmasi, /batal, /toko),
 *   lib/form-kontrol/constants (kodeJksUntuk, paritasMinggu), ../lapangan (bacaFk, kirimFk), ../shared (HARI, rentangWita, useIzinFk), components/fiori/*.
 * Main Functions: TambahLuarRute, TokoDivisiLain, KonfirmasiLuarRute, BatalkanLuarRute, labelJadwal.
 * Side Effects: HTTP baca/tulis di atas; hash #luar-rute dibuang dari URL sesudah bagian ini difokuskan. Server menegakkan semua aturan (pemilik, cabang, hari ini, principal, ganda); layar hanya mencegah
 *   kiriman yang pasti ditolak dan menampilkan kalimat penolakan server.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { MapPinPlus, RefreshCw, Undo2 } from "lucide-react";
import { Button, EmptyState, ListItem, MessageStrip, Section, StatusBadge, Nama } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import { PemilihPelanggan, usePelanggan } from "@/components/order/PemilihPelanggan";
import { ALASAN_LUAR_RUTE, CATATAN_ALASAN_MAKS, kodeJksUntuk, paritasMinggu, periksaAlasanLuarRute } from "@/lib/form-kontrol/constants";
import { isKodeNoo } from "@/lib/form-kontrol/noo-aturan";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import type { TokoLain } from "@/lib/toko-baru/daftar";
import { HARI, rentangWita, useIzinFk } from "../shared";
import { GagalKirim, bacaFk, kirimFk } from "../lapangan";
import { namaSaja } from "@/lib/nama";

const MINGGU: [string, string][] = [["ganjil", "Minggu ganjil"], ["genap", "Minggu genap"], ["all", "Setiap minggu"]];
const labelMinggu = (m: string | null | undefined) => (m === "all" ? "setiap minggu" : m === "ganjil" ? "minggu ganjil" : m === "genap" ? "minggu genap" : "minggu belum diisi");
export const labelJadwal = (hari: string | null | undefined, minggu: string | null | undefined) => `${hari || "hari belum diisi"} · ${labelMinggu(minggu)}`;

// ── Tambah (Rute hari ini) ─────────────────────────────────────────────────

/** Kode toko lengkap: C-, huruf depan, lalu nomor. Kode yang belum lengkap tidak ditanyakan ke server. */
const KODE_LENGKAP = /^C-(?=(?:[A-Z]*\d){2})[A-Z0-9]{3,20}(-[A-Z0-9 ]{1,20})?$/;
const kodeDasar = (k: string) => k.trim().toUpperCase().split("-").slice(0, 2).join("-");

/** Toko yang kodenya diketik tetapi tidak ada di divisi Sales: dicari di divisi lain, lalu bisa langsung dikunjungi. */
function TokoDivisiLain({ kode, onPilih }: { kode: string; onPilih: (t: TokoLain) => void }) {
    const [load, muatUlang] = useLoad(useCallback(async (): Promise<Load<TokoLain>> =>
        bacaFk(`/api/form-kontrol/luar-rute/toko?${new URLSearchParams({ kode })}`, (d) => d.toko as TokoLain), [kode]));
    if (load.status === "memuat") return <StatusBadge tone="info" busy>Mencari di divisi lain…</StatusBadge>;
    if (load.status === "galat" || !load.data) return <EmptyState title={`${kode} tidak ditemukan`} message={load.error ?? "Periksa kodenya."} action={<Button onClick={muatUlang}>Cari lagi</Button>} />;
    const t = load.data;
    if (t.sebab) return <MessageStrip tone="warn" title={`${t.nama} belum bisa ditambahkan.`}>{t.sebab}</MessageStrip>;
    return (
        <ul className="fi-list" style={{ display: "block", border: "1px solid var(--line)", borderRadius: "var(--r-sm)", overflow: "hidden", margin: 0 }} aria-label="Toko dari divisi lain">
            <li><ListItem nama={t.nama} title={t.kode} onClick={() => onPilih(t)} meta={t.disini ? "Sudah terdaftar di divisi Anda" : `Terdaftar di ${t.divisi.join(", ")}, belum di divisi Anda`} /></li>
        </ul>
    );
}

type TambahProps = {
    salesCode: string; principle: string; tanggal: string;
    /** Kode toko yang SUDAH di rute hari ini (kode JKS pendek atau kode pelanggan lengkap). */
    ruteKode: string[];
    onDitambah: () => void;
    /** Alasan seluruh bagian terkunci (mis. tanpa izin kirim). */
    kunci?: string;
};

export function TambahLuarRute({ salesCode, principle, tanggal, ruteKode, onDitambah, kunci }: TambahProps) {
    const [buka, setBuka] = useState(false);
    const pel = usePelanggan("sales");
    const [sibuk, setSibuk] = useState(false);
    const [galat, setGalat] = useState("");
    const [sukses, setSukses] = useState("");
    // Owner 19 Des 2026: kunjungan luar rute wajib beralasan (pilihan; "Lainnya" wajib ditulis). Server memeriksa ulang.
    const [kodeAlasan, setKodeAlasan] = useState("");
    const [catatanAlasan, setCatatanAlasan] = useState("");
    const isiAlasan = periksaAlasanLuarRute(kodeAlasan, kodeAlasan === "LAINNYA" ? catatanAlasan : "");
    const [lain, setLain] = useState<TokoLain | null>(null);
    const p = lain ? { name: lain.nama, customerNo: lain.disini ?? lain.kode } : pel.state.jenis === "siap" ? pel.state.p : null;
    const lepas = () => { pel.lepas(); setLain(null); };
    // Sama dengan server (cocokKodeRute): kode JKS "C-1" = pelanggan "C-1-CBA"; kode lengkap = dirinya.
    const sudah = p !== null && ruteKode.some((k) => kodeJksUntuk(p.customerNo).includes(k.trim().toUpperCase()));
    const alasan = kunci ?? (!p ? "Pilih pelanggan dulu" : sudah ? `${p.name} sudah ada di rute hari ini. Buka dari daftar Toko di rute.`
        : "error" in isiAlasan ? isiAlasan.error : undefined);

    // FK-MSM3: datang dari Kunjungan yang ditolak (`#luar-rute`) → bagian ini langsung tampil, tombolnya terfokus. Hash dibuang sesudahnya
    // supaya tidak menetap di URL dan memicu gulir/fokus lagi saat dimuat ulang atau dibagikan.
    useEffect(() => {
        if (window.location.hash !== "#luar-rute") return;
        const sek = document.getElementById("luar-rute");
        sek?.scrollIntoView({ block: "start" });
        sek?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus({ preventScroll: true });
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    }, []);

    async function tambah() {
        if (!p || alasan || sibuk || "error" in isiAlasan) return;
        setSibuk(true);
        setGalat("");
        try {
            await kirimFk("/api/form-kontrol/luar-rute", { salesCode, principle, date: tanggal, customerNo: p.customerNo, ...(lain && !lain.disini ? { divisiLain: true } : {}),
                alasan: isiAlasan.alasan, alasanCatatan: isiAlasan.catatan }, { ulangAman: true });
            setSukses(`${p.name} ditambahkan ke kunjungan hari ini.${lain && !lain.disini ? " Bila hasilnya Order, toko langsung didaftarkan ke divisi Anda." : ""}`);
            lepas();
            setKodeAlasan(""); setCatatanAlasan("");
            setBuka(false);
            onDitambah();
        } catch (e) {
            setGalat(e instanceof Error ? e.message : "Gagal menambah kunjungan.");
            // Jawaban tidak pasti: toko mungkin sudah masuk — rute dimuat ulang supaya terlihat (mengulang tetap aman: baris sama).
            if (e instanceof GagalKirim && e.tidakPasti) onDitambah();
        } finally { setSibuk(false); }
    }

    return (
        <Section id="luar-rute" title="Kunjungan luar rute" subtitle="toko di luar JKS hari ini">
            <div className="fi-sect-in">
                <p className="fi-small fi-muted">
                    Cari toko cabang Anda, pilih alasannya, lalu tambahkan. Toko yang baru terdaftar di divisi lain dicari dengan kode lengkapnya. Masuk JKS atau tidak, dipilih nanti di Laporan Kunjungan.
                </p>
                {sukses && <MessageStrip tone="pos" onClose={() => setSukses("")}>{sukses}</MessageStrip>}
                {!buka ? (
                    <div className="fi-btnrow">
                        <Button icon={<MapPinPlus className="fi-icon" aria-hidden />} disabled={Boolean(kunci)} disabledReason={kunci}
                            onClick={() => { setBuka(true); setSukses(""); }}>Tambah toko luar rute</Button>
                        {kunci && <span className="fi-small fi-why">{kunci}</span>}
                    </div>
                ) : (
                    <>
                        {lain ? (
                            <div className="fi-panel" role="group" aria-label="Toko dari divisi lain">
                                <b style={{ overflowWrap: "anywhere" }}>{lain.nama}</b>
                                <span className="fi-small" style={{ overflowWrap: "anywhere" }}><span className="fi-mono">{lain.disini ?? lain.kode}</span>{lain.alamat ? ` · ${lain.alamat}` : ""}</span>
                                {!lain.disini && <p className="fi-small fi-muted">Terdaftar di {lain.divisi.join(", ")}, belum di divisi Anda. Toko bisa langsung dikunjungi. Begitu hasilnya Order, toko didaftarkan ke divisi Anda.</p>}
                                <div><Button disabled={sibuk} onClick={() => setLain(null)}>Ganti toko</Button></div>
                            </div>
                        ) : (
                            <PemilihPelanggan state={pel.state} peran="sales" onPilih={(x) => { pel.pilih(x); setGalat(""); }} onLepas={pel.lepas} kunci={sibuk ? "Sedang menambah" : undefined}
                                tambahan={(kata, items, tutup) => {
                                    const kode = kata.toUpperCase();
                                    return KODE_LENGKAP.test(kode) && !items.some((x) => kodeDasar(x.customerNo) === kodeDasar(kode))
                                        ? <TokoDivisiLain key={kode} kode={kodeDasar(kode)} onPilih={(t) => { tutup(); setLain(t); setGalat(""); }} /> : null;
                                }} />
                        )}
                        <FormField label="Alasan kunjungan luar rute" required help="Alasan ini terlihat oleh SPV.">
                            {(a) => <select {...a} className="fi-input" value={kodeAlasan} disabled={sibuk} onChange={(e) => { setKodeAlasan(e.target.value); setGalat(""); }}>
                                <option value="">Pilih alasan</option>
                                {ALASAN_LUAR_RUTE.map((x) => <option key={x.kode} value={x.kode}>{x.label}</option>)}
                            </select>}
                        </FormField>
                        {kodeAlasan === "LAINNYA" && (
                            <FormField label="Tulis alasannya" required>
                                {(a) => <textarea {...a} className="fi-input" rows={2} maxLength={CATATAN_ALASAN_MAKS} value={catatanAlasan} disabled={sibuk}
                                    placeholder="Mis. diminta bantu sales lain yang sakit" onChange={(e) => setCatatanAlasan(e.target.value)} />}
                            </FormField>
                        )}
                        {galat && <MessageStrip tone="neg" title="Belum ditambahkan.">{galat}</MessageStrip>}
                        <div className="fi-btnrow">
                            <Button variant="primary" busy={sibuk} disabled={Boolean(alasan)} disabledReason={alasan} onClick={() => void tambah()}>Tambah ke kunjungan</Button>
                            <Button variant="tertiary" disabled={sibuk} onClick={() => { setBuka(false); lepas(); setGalat(""); }}>Batal</Button>
                        </div>
                        {p && alasan && <p className="fi-small fi-why">{alasan}</p>}
                    </>
                )}
            </div>
        </Section>
    );
}

// ── Batalkan (Rute hari ini, owner 13 Okt) ─────────────────────────────────

export const PESAN_BATAL_TAK_PASTI = "Jawaban server tidak jelas, jadi belum pasti batal. Muat ulang rute dan periksa dulu sebelum mengulang.";

/**
 * Tombol "Batalkan" kunjungan luar rute yang salah tambah + dialog. Pemanggil hanya menampilkannya untuk kunjungan luar rute hari ini milik
 * salesman yang belum punya check-in/status; server menegakkan semua syarat (milik sendiri, hari ini, belum ada catatan kunjungan apa pun) dan
 * kalimat penolakannya tampil di dialog. Jawaban tidak pasti → `onTakPasti` (pemanggil mengunci semua Batalkan sampai rute dimuat ulang).
 */
export function BatalkanLuarRute({ id, custName, custCode, kunci, onBatal, onTakPasti }: {
    id: string; custName: string; custCode: string; kunci?: string; onBatal: () => void; onTakPasti: () => void;
}) {
    const [buka, setBuka] = useState(false);
    const noo = isKodeNoo(custCode);
    return (
        <>
            <Button variant="tertiary" icon={<Undo2 className="fi-icon" aria-hidden />} aria-label={`Batalkan kunjungan ${custName}`}
                disabled={Boolean(kunci)} disabledReason={kunci} onClick={() => setBuka(true)}>Batalkan</Button>
            <ConfirmDialog open={buka} onClose={() => setBuka(false)} title={`Batalkan kunjungan ${namaSaja(custName)}?`} tone="negative"
                description={noo
                    // Membatalkan KUNJUNGAN tidak membatalkan pengajuan toko baru; jalan kembali disebut.
                    ? "Toko keluar dari kunjungan hari ini. Pengajuan toko barunya tetap menunggu SPV. Untuk mengunjungi lagi, buka tab Toko Baru (NOO), pilih toko, lalu Kunjungi hari ini."
                    : "Untuk toko yang salah ditambahkan. Toko keluar dari kunjungan hari ini dan bisa ditambah lagi bila perlu. Riwayatnya tetap tercatat."}
                facts={[["Toko", `${namaSaja(custName)} · ${custCode}`], ["Jenis", noo ? "Toko baru (NOO) · hari ini" : "Luar rute · hari ini"]]}
                confirmLabel="Batalkan kunjungan" cancelLabel="Kembali" confirmDisabled={kunci}
                onConfirm={async () => {
                    try {
                        await kirimFk("/api/form-kontrol/luar-rute/batal", { id });
                    } catch (e) {
                        if (e instanceof GagalKirim && e.tidakPasti) { onTakPasti(); throw new Error(PESAN_BATAL_TAK_PASTI); }
                        throw e;
                    }
                    setBuka(false);
                    onBatal();
                }} />
        </>
    );
}

// ── Konfirmasi (Laporan kunjungan) ────────────────────────────────────────────

type JksTerkait = { salesCode: string; salesName: string; custCode: string; hariKunjungan: string | null; mingguPattern: string };
type BarisLuar = {
    id: string; tanggal: string; custCode: string; custName: string; principle: string;
    konfirmasi: "menunggu" | "jks" | "tidak" | "sudah_jks"; hari: string | null; mingguPattern: string | null;
    dikonfirmasiOlehNama: string | null; dikonfirmasiPada: string | null;
    status: string | null; noOrderReasonCode: string | null; checkinAt: string | null; checkoutAt: string | null;
    jksSaya: JksTerkait[]; jksLain: JksTerkait[];
};

const hasil = (s: string | null) => (s === "ordered" || s === "active" ? "order" : s === "not_order" ? "tidak order" : "belum ada status");

/**
 * Toko luar rute yang sudah DIKUNJUNGI (check-in) pada `tanggal` + yang masih menunggu dari hari sebelumnya. `onMenunggu` = jumlah yang belum
 * diputuskan (untuk dialog kirim laporan; tidak menahan kiriman). `onDikunjungi` = jumlah kunjungan luar rute pada `tanggal` (null = daftar
 * belum terbaca): Laporan kunjungan menampilkannya terpisah dari Total toko JKS.
 */
export function KonfirmasiLuarRute({ salesCode, tanggal, onMenunggu, onDikunjungi }: {
    salesCode: string; tanggal: string; onMenunggu: (n: number) => void; onDikunjungi?: (n: number | null) => void;
}) {
    const tanpaIzin = useIzinFk("submit");
    const [load, muatUlang] = useLoad(useCallback(async (): Promise<Load<BarisLuar[]>> =>
        bacaFk(`/api/form-kontrol/luar-rute?${new URLSearchParams({ salesCode, date: tanggal })}`, (d) => (Array.isArray(d.rows) ? d.rows : []) as BarisLuar[]),
    [salesCode, tanggal]));
    // Keputusan yang tersimpan sesi ini (menutup jeda sampai muat ulang selesai) dan pilihan hari/minggu per toko.
    const [putus, setPutus] = useState<Record<string, Pick<BarisLuar, "konfirmasi" | "hari" | "mingguPattern">>>({});
    const [pilih, setPilih] = useState<Record<string, { hari: string; minggu: string }>>({});
    const [sibuk, setSibuk] = useState("");
    const [galat, setGalat] = useState<Record<string, string>>({});

    const rows = (load.data ?? []).filter((r) => r.checkinAt).map((r) => ({ ...r, ...(putus[r.id] ?? {}) }));
    const menunggu = rows.filter((r) => r.konfirmasi === "menunggu").length;
    const dikunjungi = load.data ? rows.filter((r) => r.tanggal === tanggal).length : null;
    useEffect(() => { onDikunjungi?.(dikunjungi); }, [dikunjungi, onDikunjungi]);
    // Paritas minggu laporan = hitungan rute (acuan owner 12 Okt 2026 = genap, selang-seling), supaya pilihan ganjil/genap tidak ditebak.
    const mingguIni = paritasMinggu(tanggal);
    useEffect(() => { onMenunggu(menunggu); }, [menunggu, onMenunggu]);

    /** Mengembalikan pesan galat (null = tersimpan) supaya dialog konfirmasi bisa menampilkannya; isi kiriman dan urutan panggilan tidak berubah. */
    async function putuskan(r: BarisLuar, isi: { keputusan: "jks"; hari: string; mingguPattern: string } | { keputusan: "tidak" }): Promise<string | null> {
        setSibuk(r.id);
        setGalat((g) => ({ ...g, [r.id]: "" }));
        try {
            await kirimFk("/api/form-kontrol/luar-rute/konfirmasi", { id: r.id, salesCode, ...isi });
            setPutus((x) => ({ ...x, [r.id]: isi.keputusan === "jks"
                ? { konfirmasi: "jks", hari: isi.hari, mingguPattern: isi.mingguPattern } : { konfirmasi: "tidak", hari: null, mingguPattern: null } }));
            muatUlang();
            return null;
        } catch (e) {
            const pesan = e instanceof Error ? e.message : "Keputusan belum tersimpan.";
            setGalat((g) => ({ ...g, [r.id]: pesan }));
            // 404/409 (server sudah mengubah/menolak baris, mis. jadi "sudah di JKS") atau jawaban tak pasti → daftar dimuat
            // ulang supaya layar = keadaan server; selama memuat semua keputusan dikunci.
            if (e instanceof GagalKirim && (e.tidakPasti || e.status === 404 || e.status === 409)) muatUlang();
            return pesan;
        } finally { setSibuk(""); }
    }
    // Memasukkan toko ke JKS menulis data induk (rute salesman), jadi lewat dialog; "Jangan masukkan" dan "nanti" tidak menulis JKS.
    const [masukJks, setMasukJks] = useState<{ r: BarisLuar; hari: string; minggu: string } | null>(null);
    const kunciMuat = load.status === "memuat" ? "Menunggu daftar dimuat ulang"
        : load.status === "galat" ? "Daftar gagal dimuat ulang; tekan Coba lagi dulu" : undefined;

    if (load.status === "galat" && !load.data) {
        return (
            <Section title="Toko luar rute" subtitle="belum termuat">
                <div className="fi-sect-in">
                    <MessageStrip tone="neg" title="Daftar toko luar rute gagal dimuat.">
                        {load.error} Laporan tetap bisa dikirim; keputusan JKS bisa dibuat nanti.{" "}
                        <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang}>Coba lagi</Button>
                    </MessageStrip>
                </div>
            </Section>
        );
    }
    if (rows.length === 0) return null;
    return (
        <Section title="Toko luar rute" subtitle={menunggu ? `${menunggu} menunggu keputusan` : "semua sudah diputuskan"}>
            <div className="fi-sect-in">
                <p className="fi-small fi-muted">
                    Putuskan per toko: masukkan ke JKS Anda (hari + minggu) atau tidak. Boleh diputuskan nanti, laporan tetap bisa dikirim.
                </p>
                {tanpaIzin && <p className="fi-small fi-why">{tanpaIzin}</p>}
                {load.status === "galat" && (
                    <MessageStrip tone="neg" title="Gagal memuat ulang daftar toko luar rute.">
                        {load.error} Yang tampil adalah hasil sebelumnya. Keputusan baru bisa disimpan sesudah daftar termuat.{" "}
                        <Button variant="tertiary" icon={<RefreshCw className="fi-icon" aria-hidden />} onClick={muatUlang}>Coba lagi</Button>
                    </MessageStrip>
                )}
                <ul aria-label="Toko luar rute" style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 12 }}>
                    {rows.map((r) => {
                        const pl = pilih[r.id] ?? { hari: "", minggu: "" };
                        const kunciTidak = tanpaIzin ?? kunciMuat;
                        const kurang = kunciTidak ?? (!pl.hari ? "Pilih hari" : !pl.minggu ? "Pilih minggu" : undefined);
                        const ubah = (k: "hari" | "minggu", v: string) => setPilih((x) => ({ ...x, [r.id]: { ...pl, [k]: v } }));
                        return (
                            <li key={r.id} className="fi-panel" style={{ minWidth: 0 }}>
                                <div className="grid gap-1" style={{ minWidth: 0 }}>
                                    <b style={{ overflowWrap: "anywhere" }}><Nama tanpaKode>{r.custName}</Nama></b>
                                    <span className="fi-small fi-muted">
                                        <span className="fi-mono">{r.custCode}</span>
                                        {r.tanggal !== tanggal ? ` · Kunjungan ${tanggalPendek(r.tanggal)}` : ""} · {hasil(r.status)} · {rentangWita(r.checkinAt, r.checkoutAt)} WITA
                                    </span>
                                </div>
                                {r.jksLain.length > 0 && r.konfirmasi === "menunggu" && (
                                    <MessageStrip tone="warn" title="Sudah di JKS salesman lain:">
                                        {r.jksLain.map((j) => `${j.salesCode} ${namaSaja(j.salesName)} (${labelJadwal(j.hariKunjungan, j.mingguPattern)})`).join("; ")}. Bila dimasukkan, toko ini
                                        juga ada di JKS Anda. Pastikan dengan SPV.
                                    </MessageStrip>
                                )}
                                {r.konfirmasi === "jks" && <div><StatusBadge tone="pos">Masuk JKS: {labelJadwal(r.hari, r.mingguPattern)}</StatusBadge></div>}
                                {r.konfirmasi === "tidak" && <div><StatusBadge tone="neu">Tidak dimasukkan JKS</StatusBadge></div>}
                                {r.konfirmasi === "sudah_jks" && (
                                    <div><StatusBadge tone="info">Sudah di JKS Anda{r.jksSaya[0] ? `: ${labelJadwal(r.jksSaya[0].hariKunjungan, r.jksSaya[0].mingguPattern)}` : ""}</StatusBadge></div>
                                )}
                                {r.konfirmasi === "menunggu" && (
                                    <>
                                        <div className="fi-formgrid">
                                            <FormField label="Hari">
                                                {(a) => (
                                                    <select {...a} aria-label={`Hari kunjungan ${r.custName}`} className="fi-input" value={pl.hari} disabled={sibuk === r.id}
                                                        onChange={(e) => ubah("hari", e.target.value)}>
                                                        <option value="">Pilih hari</option>
                                                        {HARI.map((h) => <option key={h} value={h}>{h}</option>)}
                                                    </select>
                                                )}
                                            </FormField>
                                            <FormField label="Minggu">
                                                {(a) => (
                                                    <select {...a} aria-label={`Minggu kunjungan ${r.custName}`} className="fi-input" value={pl.minggu} disabled={sibuk === r.id}
                                                        onChange={(e) => ubah("minggu", e.target.value)}>
                                                        <option value="">Pilih minggu</option>
                                                        {MINGGU.map(([v, l]) => <option key={v} value={v}>{l}{v === mingguIni ? " (minggu ini)" : ""}</option>)}
                                                    </select>
                                                )}
                                            </FormField>
                                        </div>
                                        {galat[r.id] && <MessageStrip tone="neg" title="Keputusan belum tersimpan.">{galat[r.id]}</MessageStrip>}
                                        <div className="fi-btnrow">
                                            <Button variant="primary" busy={sibuk === r.id} disabled={Boolean(kurang) || Boolean(sibuk)} disabledReason={kurang}
                                                aria-label={`Masukkan ke JKS: ${r.custName}`}
                                                onClick={() => setMasukJks({ r, hari: pl.hari, minggu: pl.minggu })}>Masukkan ke JKS</Button>
                                            <Button variant="secondary" disabled={Boolean(kunciTidak) || Boolean(sibuk)} disabledReason={kunciTidak}
                                                aria-label={`Jangan masukkan JKS: ${r.custName}`}
                                                onClick={() => void putuskan(r, { keputusan: "tidak" })}>Jangan masukkan JKS</Button>
                                        </div>
                                        {/* Alasan tombol nonaktif terlihat (layar sentuh tidak menampilkan title). */}
                                        {kurang && kurang !== tanpaIzin && <p className="fi-small fi-why">{kurang}</p>}
                                    </>
                                )}
                            </li>
                        );
                    })}
                </ul>
            </div>
            <ConfirmDialog open={masukJks !== null} onClose={() => setMasukJks(null)} title={`Masukkan ${masukJks?.r.custName ?? "toko"} ke JKS?`}
                description="Toko ditambahkan ke JKS Anda dan tampil di rute pada hari dan minggu yang dipilih. Keputusan ini tidak bisa diubah dari layar ini."
                facts={masukJks ? [
                    ["Toko", `${namaSaja(masukJks.r.custName)} · ${masukJks.r.custCode}`],
                    ["Jadwal", labelJadwal(masukJks.hari, masukJks.minggu)],
                    ["Salesman · principal", `${salesCode} · ${masukJks.r.principle}`],
                    ...(masukJks.r.jksLain.length ? [["Juga ada di JKS", masukJks.r.jksLain.map((j) => `${j.salesCode} ${namaSaja(j.salesName)}`).join("; ")] as [string, string]] : []),
                ] : []}
                factsAlign="start" confirmLabel="Masukkan ke JKS" cancelLabel="Kembali" confirmDisabled={tanpaIzin ?? kunciMuat}
                onConfirm={async () => {
                    const d = masukJks!;
                    const galatSimpan = await putuskan(d.r, { keputusan: "jks", hari: d.hari, mingguPattern: d.minggu });
                    if (galatSimpan) throw new Error(galatSimpan);
                    setMasukJks(null);
                }} />
        </Section>
    );
}
