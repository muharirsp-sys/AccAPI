/*
 * Tujuan: Layar Kasir dan Incaso (Fiori K2b, BL-59, it11; tiga sumber P0.4 owner 22 Des): per ORANG per hari, laporan Sales (Form Kontrol) |
 *   setoran Kasir (per kejadian, metode, bank) | pelunasan Incaso dari cache Accurate (K1b), berikut kasus selisih bernomor hari itu. Kepala (tanggal WITA, status hari, status baca, Segarkan / Baca penuh / Buka kembali), KPI, daftar orang
 *   + uang tak teralokasi + non-kas (kolom 1 FCL), rincian orang (kolom 2), kaki "Catat setoran…" / "Tutup hari…" (satu alasan di kaki,
 *   alasan setoran lain di badan halaman).
 *   Aturan: angka Incaso null = "belum terbaca" (BUKAN 0); tulis terkunci beralasan TERLIHAT (terkunci / memuat / galat / usang / tanpa izin /
 *   tidak pasti belum diperiksa); Tutup -> bila belum segar, segarkan berulang (jeda ≥ 6 dtk, maks 20×, Batal) -> muat ulang -> dialog
 *   hanya bila penghalang kosong; jawaban TIDAK PASTI -> muat ulang + bandingkan, TANPA ulang otomatis; lewat kunciBerikutnya -> muat ulang.
 * Caller: app/(dashboard)/kasir/page.tsx.
 * Dependensi: GET /api/kasir, POST /api/kasir/segarkan (kontrak docs/handover/KASIR-KONTRAK.md §7–§8), ./bersama, ./DialogKasir, components/fiori,
 *   lib/tampil (KOSONG).
 * Main Functions: Kasir (default), DetailOrang.
 * Side Effects: fetch (baca + segarkan baca-saja); tulis lewat DialogKasir; timer kunci 20.00 & jeda segarkan; "hari ini" WITA dihitung ulang
 *   di klien (useHariBeku: fokus/terlihat + 30 dtk), layar di hari lama ikut pindah bila tidak ada dialog/pembacaan berjalan (No 109).
 */
"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HandCoins, LockKeyholeOpen, Lock, RefreshCw, RotateCcw } from "lucide-react";
import {
    Button, EmptyState, ErrorState, FlexibleColumnLayout, FooterToolbar, ListItem, MessageStrip, Section, Skeleton, StatusBadge, type Tone,
} from "@/components/fiori/core";
import { FormField, useLoad, type Load } from "@/components/fiori/interactive";
import {
    ALASAN, bacaHari, bacaRincian, LABEL_KASUS, LABEL_PIC, LABEL_STATUS, LABEL_TINDAK, labelEmber, labelMetode, namaTampil, perluDijelaskan, rp, segarkan,
    senDari, tanggalPanjang, waktuWita, type BarisOrang, type Hari, type KasusHari, type Metode, type Rincian, type StatusBaca,
} from "./bersama";
import { DialogBuka, DialogHapus, DialogJelaskan, DialogSetoran, DialogTutup, type Kabar, type TargetJelaskan } from "./DialogKasir";
import { KOSONG } from "@/lib/tampil";
import { useHariBeku } from "../form-kontrol/lapangan";

/** Segarkan berulang (§7 catatan K2): jeda ≥ 6 dtk antarpanggilan + batas ulang. */
export const JEDA_SEGARKAN_MS = 6_000;
export const MAKS_SEGARKAN = 20;

type Dialog = { jenis: "setoran"; orang: string | null; ganti?: string } | { jenis: "jelaskan"; target: TargetJelaskan } | { jenis: "tutup" } | { jenis: "buka" } | { jenis: "hapus" };
type Ragu = { aksi: string; status: "memeriksa" | "selesai" | "gagal"; teks?: string; periksa: (h: Hari) => string };
type Proses = { tujuan: "segarkan" | "tutup"; percobaan: number; teks: string };
type Pesan = { tone: "neg" | "warn" | "info"; teks: string };

const SEBAB_BACA: Record<string, string> = {
    sesi_sinkron: "login Accurate untuk akun sinkron sudah habis", hak_akses: "akun sinkron tidak punya izin", batas_laju: "Accurate sedang membatasi permintaan",
    accurate_5xx: "Accurate sedang bermasalah", jaringan: "koneksi ke Accurate putus", tidak_pasti: "jawaban Accurate tidak jelas",
    ditolak: "ada pelunasan yang tidak bisa dibaca", bentuk: "ada pelunasan yang isinya tidak dikenali", nominal: "ada nominal yang salah", terpotong: "daftar dari Accurate tidak lengkap",
    hapus_massal: "penghapusan menunggu konfirmasi OM/Admin",
};
const DITOLAK_PEMBACA = new Set(["ditolak", "bentuk", "nominal"]);

function statusBaca(b: StatusBaca | null): { tone: Tone; teks: string } {
    if (!b) return { tone: "neg", teks: "Accurate belum tersambung" };
    const n = b.jumlahDaftar !== null && b.sisaDetail !== null ? `${b.jumlahDaftar - b.sisaDetail}/${b.jumlahDaftar}` : "";
    const tunda = b.penuhTertundaPada ? ` · baca ulang semua tertunda sejak ${waktuWita(b.penuhTertundaPada)} WITA` : "";
    const dasar: { tone: Tone; teks: string } = b.status === "lengkap" ? { tone: "pos", teks: `Lengkap ${waktuWita(b.lengkapPada)} WITA${b.akun ? ` · akun sinkron ${b.akun}` : ""}` }
        : b.status === "sebagian" ? { tone: "info", teks: `Membaca ${n || "sebagian"}` }
        : b.status === "berjalan" ? (b.aktif ? { tone: "info", teks: "Sedang dibaca" } : { tone: "warn", teks: "Pembacaan terhenti; tekan Muat ulang pelunasan" })
        : b.status === "gagal" ? { tone: "neg", teks: `Gagal dibaca: ${SEBAB_BACA[b.sebab ?? ""] ?? "sebab tidak dikenal"}${b.pesan ? `. ${b.pesan}` : ""}` }
        : { tone: "warn", teks: "Belum dibaca; tekan Muat ulang pelunasan" };
    return { ...dasar, teks: dasar.teks + tunda };
}

function statusHari(h: Hari): { tone: Tone; teks: string } {
    const ev = h.hari.event;
    if (h.hari.terkunci) {
        const tutup = [...ev].reverse().find((e) => e.jenis === "tutup");
        return h.hari.sebab === "tutup" && tutup ? { tone: "pos", teks: `Ditutup ${waktuWita(tutup.pada)} WITA oleh ${tutup.oleh}` } : { tone: "neu", teks: "Terkunci otomatis 20.00 WITA" };
    }
    const akhir = ev.at(-1);
    if (akhir?.jenis === "buka") return { tone: "warn", teks: `Dibuka kembali oleh ${akhir.oleh}: ${akhir.alasan ?? ""} · terkunci lagi ${waktuWita(h.hari.kunciBerikutnya)} WITA` };
    const sampai = waktuWita(h.hari.kunciBerikutnya);
    return { tone: "info", teks: `Terbuka sampai ${sampai === KOSONG ? "20.00" : sampai} WITA` };
}

const badgeOrang = (b: BarisOrang) => b.status === null ? <StatusBadge tone="neu">Incaso belum terbaca</StatusBadge>
    : perluDijelaskan(b.status) && b.dijelaskan ? <StatusBadge tone="info">Dijelaskan</StatusBadge>
        : <StatusBadge tone={LABEL_STATUS[b.status].tone}>{LABEL_STATUS[b.status].label}</StatusBadge>;

const tunda = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export default function Kasir({ permKeys, tanggalAwal, hariIni, jamServerMs }: { permKeys: string[]; tanggalAwal: string; hariIni: string; jamServerMs: number }) {
    const keys = useMemo(() => new Set(permKeys), [permKeys]);
    const izin = { catat: keys.has("kasir.catat"), tutup: keys.has("kasir.tutup"), buka: keys.has("kasir.buka") };
    const [tanggal, setTanggal] = useState(tanggalAwal);
    const [load, muatUlang] = useLoad(useCallback(() => bacaHari(tanggal), [tanggal]));
    const h = load.data;
    const [pilih, setPilih] = useState<string | null>(null);
    const [dialog, setDialog] = useState<Dialog | null>(null);
    const [sukses, setSukses] = useState<string | null>(null);
    const [ragu, setRagu] = useState<Ragu | null>(null);
    const [proses, setProses] = useState<Proses | null>(null);
    const [pesanBaca, setPesanBaca] = useState<Pesan | null>(null);
    /** Kunci yang terlewat menurut timer + `sekarang` server data saat itu (pulih bila GET baru menyatakan server belum sampai kunci itu). */
    const [lewat, setLewat] = useState<{ kb: string; sekarang: string } | null>(null);
    const token = useRef<{ batal: boolean } | null>(null);
    /** Naik tiap kali pemeriksaan "belum pasti" dimulai atau tanggal diganti: hasil pemeriksaan lama diabaikan. */
    const raguKe = useRef(0);
    const muatRef = useRef(muatUlang);
    useEffect(() => { muatRef.current = muatUlang; });
    useEffect(() => () => { if (token.current) token.current.batal = true; }, []);

    // Lewat kunciBerikutnya (20.00 WITA / akhir jendela buka) -> tulis dikunci dan data dimuat ulang sendiri. Jeda dihitung dari jam SERVER
    // (`sekarang` jawaban GET; efek berjalan sesaat sesudah data tiba), bukan jam peramban yang bisa miring. Tiap GET baru menjadwalkan ulang.
    const kb = h?.hari.kunciBerikutnya ?? null;
    const sekarangServer = h?.sekarang ?? null;
    useEffect(() => {
        if (!kb || !sekarangServer) return;
        const ms = Date.parse(kb) - Date.parse(sekarangServer);
        if (!Number.isFinite(ms)) return;
        const t = setTimeout(() => { setLewat({ kb, sekarang: sekarangServer }); muatRef.current(); }, Math.min(Math.max(ms, 0) + 1_000, 2_147_000_000));
        return () => clearTimeout(t);
    }, [kb, sekarangServer]);

    const [tawar, setTawar] = useState<string | null>(null); // hari baru yang ditawarkan (strip "Pindah ke hari ini")
    const pindahKe = (t: string) => {
        if (token.current) token.current.batal = true;
        raguKe.current += 1;
        setTanggal(t); setPilih(null); setDialog(null); setSukses(null); setRagu(null); setProses(null); setPesanBaca(null); setTawar(null);
    };
    // "Hari ini" dihitung ulang di klien (WITA) saat tab fokus/terlihat lagi dan lewat tengah malam (owner 27 Okt, audit No 109): layar yang
    // masih di hari lama ikut pindah; tanggal pilihan user tidak ditimpa; dialog, pembacaan, dan hasil tulis yang belum pasti (strip "belum
    // pasti", juga selama diperiksa) tidak dipindah diam-diam: strip "Pindah ke hari ini" (tinjauan K2 S-1).
    // Hari dihitung dari jam SERVER (selisih sekali saat dibuka), bukan jam peramban yang bisa miring: route menolak tanggal di atas hari server
    // (tinjauan K2 R-1). ponytail: selisih memuat latensi render (detik); diperbarui hanya saat halaman dimuat ulang.
    const [selisihJam] = useState(() => jamServerMs - Date.now());
    const { hariBaru: hariKini } = useHariBeku((baru, lama) => {
        if (tanggal !== lama) return;
        if (dialog || proses || ragu) setTawar(baru); else pindahKe(baru);
    }, selisihJam);
    const batasHari = hariKini > hariIni ? hariKini : hariIni;
    const gantiTanggal = (t: string) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || t > batasHari) return;
        pindahKe(t);
    };

    async function periksaRagu(aksi: string, periksa: (x: Hari) => string) {
        const ke = ++raguKe.current;
        setRagu({ aksi, periksa, status: "memeriksa" });
        const l = await bacaHari(tanggal);
        if (ke !== raguKe.current) return; // tanggal sudah diganti: hasil ini milik tanggal lain
        muatRef.current();
        setRagu(l.status === "siap" && l.data ? { aksi, periksa, status: "selesai", teks: periksa(l.data) } : { aksi, periksa, status: "gagal", teks: l.error });
    }

    const kabar: Kabar = {
        selesai: (pesan) => { setDialog(null); setSukses(pesan); muatUlang(); },
        ragu: (aksi, periksa) => { setDialog(null); setSukses(null); void periksaRagu(aksi, periksa); },
        muatUlang,
        tutup: () => setDialog(null),
    };

    /** Segarkan (baca-saja Accurate) berulang sampai lengkap; tujuan "tutup" lalu membuka dialog Tutup hanya bila segar ∧ penghalang kosong. */
    async function bacaPelunasan(tujuan: Proses["tujuan"], opsi: { penuh?: boolean; konfirmasiHapus?: boolean } = {}) {
        if (token.current) token.current.batal = true;
        const tk = { batal: false };
        token.current = tk;
        const t = tanggal;
        setPesanBaca(null); setSukses(null);
        let pertama = opsi;
        let hasil: Pesan | null = null;
        let lengkap = false;
        let teks = "Membaca pelunasan Accurate…";
        for (let i = 1; i <= MAKS_SEGARKAN; i++) {
            setProses({ tujuan, percobaan: i, teks });
            const j = await segarkan(t, pertama);
            // Ditolak karena pembaca lain sedang jalan = permintaan ini belum dikerjakan: "Baca penuh" / "Konfirmasi hapus" ikut di percobaan berikutnya.
            if (j.jenis !== "tolak" || j.kode !== "SEDANG_DIBACA") pertama = {};
            if (tk.batal) return;
            const st = (j.jenis === "ragu" ? null : j.data.status ?? null) as StatusBaca | null;
            const nN = st && st.jumlahDaftar !== null && st.sisaDetail !== null ? ` ${st.jumlahDaftar - st.sisaDetail}/${st.jumlahDaftar}` : "";
            if (j.jenis === "ok" && st?.status !== "sebagian") { lengkap = st?.status === "lengkap"; if (!lengkap) hasil = { tone: "warn", teks: statusBaca(st).teks }; break; }
            if (j.jenis === "ok") teks = `Membaca${nN || " sebagian"}`;
            else if (j.jenis === "tolak" && j.kode === "SEDANG_DIBACA") teks = `Sedang dibaca orang lain${nN}…`;
            else {
                // 502 BACA_GAGAL / 503 SESI_SINKRON / 409 HAPUS_MASSAL = jawaban PASTI dari pembaca baca-saja: berhenti, tampilkan sebabnya.
                hasil = j.jenis === "ragu"
                    ? { tone: "warn", teks: "Pelunasan belum tentu terbaca karena koneksi atau server bermasalah. Tekan Muat ulang pelunasan lagi; tidak ada data yang berubah." }
                    : { tone: j.kode === "HAPUS_MASSAL" ? "warn" : "neg", teks: j.pesan };
                break;
            }
            if (i === MAKS_SEGARKAN) { hasil = { tone: "warn", teks: `Pelunasan belum terbaca lengkap sesudah ${MAKS_SEGARKAN} kali membaca; coba lagi nanti.` }; break; }
            setProses({ tujuan, percobaan: i, teks });
            await tunda(JEDA_SEGARKAN_MS);
            if (tk.batal) return;
        }
        setProses(null);
        if (tujuan === "tutup" && lengkap) {
            const l = await bacaHari(t);
            muatRef.current();
            if (tk.batal) return;
            if (l.status === "siap" && l.data) {
                const p = l.data.penghalangTutup;
                if (l.data.hari.terkunci) hasil = { tone: "info", teks: statusHari(l.data).teks };
                else if (!l.data.segarUntukTutup) hasil = { tone: "warn", teks: "Pelunasan terakhir dibaca lebih dari 15 menit lalu; tekan Tutup hari lagi." };
                else if (!p || !p.bisaDitutup) hasil = { tone: "warn", teks: `Hari belum bisa ditutup: ${(p?.alasan ?? ["angka Incaso belum lengkap."]).join(" ")}` };
                else setDialog((d) => d ?? { jenis: "tutup" }); // dialog lain yang sedang diisi (mis. setoran) tidak diganti
            } else hasil = { tone: "neg", teks: l.error ?? "Data hari gagal dimuat." };
        } else muatRef.current();
        setPesanBaca(hasil);
    }

    const batalBaca = () => { if (token.current) token.current.batal = true; setProses(null); muatUlang(); };

    // ── Kunci tulis (alasan TERLIHAT, tanpa nama kunci mentah) ─────────────────────────────────────────────
    // Usang = timer kunci berbunyi dan belum ada GET baru, ATAU GET baru pun menyatakan jam server sudah melewati kunci itu.
    const usang = Boolean(h && lewat && lewat.kb === h.hari.kunciBerikutnya && (lewat.sekarang === h.sekarang || Date.parse(h.sekarang) >= Date.parse(lewat.kb)));
    const kunciUmum = load.status === "memuat" ? (h ? "Data hari sedang dimuat ulang…" : "Data hari sedang dimuat…")
        : load.status === "galat" ? "Data hari gagal dimuat ulang; muat ulang dulu."
            : usang ? "Sudah lewat pukul 20.00 WITA; data dimuat ulang…"
                : ragu && ragu.status !== "selesai" ? "Hasil penyimpanan sebelumnya belum pasti; tunggu sampai selesai diperiksa."
                    : undefined;
    const kunciHari = !h ? undefined : h.hari.terkunci
        ? (h.hari.sebab === "tutup" ? "Hari sudah ditutup; setoran dan penjelasan terkunci. Membuka kembali hanya OM/Admin."
            : "Hari terkunci otomatis 20.00 WITA; setoran dan penjelasan terkunci. Membuka kembali hanya OM/Admin.")
        : undefined;
    const kunciSetoran = !izin.catat ? ALASAN.catat : kunciUmum ?? kunciHari;
    const kunciJelaskan = kunciSetoran ?? (!h?.baca ? "Accurate belum tersambung; minta admin login ulang di halaman Sesi Accurate."
        : !h.incaso.lengkap ? "Angka Incaso belum terbaca lengkap; tekan Muat ulang pelunasan dulu." : undefined);
    const ditolak = h?.baca && h.baca.sebab !== "hapus_massal" ? h.baca.ditolak.filter((d) => DITOLAK_PEMBACA.has(d.sebab) || h.baca?.sebab === "ditolak") : [];
    const hapusMassal = h?.baca?.status === "gagal" && h.baca.sebab === "hapus_massal";
    const penghalang = h?.incaso.lengkap && h.penghalangTutup && !h.penghalangTutup.bisaDitutup ? h.penghalangTutup.alasan : null;
    const kunciTutup = !izin.tutup ? ALASAN.tutup : kunciUmum ?? (!h ? undefined
        : h.hari.terkunci ? (h.hari.sebab === "tutup" ? "Hari sudah ditutup." : "Hari terkunci otomatis 20.00 WITA; buka kembali dulu (OM/Admin).")
            : proses ? "Sedang membaca pelunasan Accurate…"
                : !h.baca ? "Accurate belum tersambung; minta admin login ulang di halaman Sesi Accurate."
                    : hapusMassal ? "Ada pelunasan yang hilang di Accurate; penghapusannya menunggu konfirmasi OM/Admin."
                        : ditolak.length ? "Ada pelunasan yang tidak bisa dibaca; perbaiki dulu di Accurate."
                            : penghalang ? `${penghalang.length} hal belum dijelaskan: ${penghalang[0]}`
                                : undefined);

    function mulaiTutup() {
        if (!h) return;
        if (h.incaso.lengkap && h.segarUntukTutup && h.penghalangTutup?.bisaDitutup) setDialog({ jenis: "tutup" });
        else void bacaPelunasan("tutup");
    }

    // ── Render ─────────────────────────────────────────────────────────────────────────────────────────────
    const sh = h ? statusHari(h) : null;
    const sb = h ? statusBaca(h.baca) : null;
    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Keuangan</span></li><li><span aria-current="page">Kasir dan Incaso</span></li></ol></nav>
            <div className="fi-page-bar">
                <h1>Kasir dan Incaso</h1>
                {sh && <span aria-live="polite"><StatusBadge tone={sh.tone} wrap>{sh.teks}</StatusBadge></span>}
                <span className="fi-spacer" />
                <Button icon={<RefreshCw className="fi-icon" aria-hidden />} busy={proses?.tujuan === "segarkan"} disabled={Boolean(proses) || !h}
                    disabledReason={proses ? "Sedang membaca pelunasan" : "Data hari belum dimuat"} onClick={() => void bacaPelunasan("segarkan")}>Muat ulang pelunasan</Button>
                {izin.buka && (
                    <Button variant="tertiary" icon={<RotateCcw className="fi-icon" aria-hidden />} disabled={Boolean(proses) || !h}
                        disabledReason={proses ? "Sedang membaca pelunasan" : "Data hari belum dimuat"} onClick={() => void bacaPelunasan("segarkan", { penuh: true })}>Baca ulang semua</Button>
                )}
                {h?.hari.terkunci && (
                    <Button icon={<LockKeyholeOpen className="fi-icon" aria-hidden />} disabled={!izin.buka || Boolean(kunciUmum)}
                        disabledReason={!izin.buka ? ALASAN.buka : kunciUmum} onClick={() => setDialog({ jenis: "buka" })}>Buka kembali…</Button>
                )}
            </div>
            <p>Cocok berarti laporan tagih Sales, setoran Kasir, dan pelunasan Accurate sama. Setoran boleh dibulatkan ke atas ke Rp 100.</p>
            <div className="flex flex-wrap items-end gap-3">
                <FormField label="Tanggal">
                    {(a) => <input {...a} className="fi-input" type="date" max={batasHari} value={tanggal} onChange={(e) => gantiTanggal(e.target.value)} />}
                </FormField>
                <dl className="fi-attrs">
                    <div><dt>Hari</dt><dd>{tanggalPanjang(tanggal)}{h && !h.hari.hariKerja ? " (hari libur)" : ""}</dd></div>
                    <div><dt>Pelunasan Accurate</dt><dd>{sb ? <StatusBadge tone={sb.tone} wrap busy={h?.baca?.status === "berjalan" && h.baca.aktif}>{sb.teks}</StatusBadge> : KOSONG}</dd></div>
                    {h?.hari.terkunci && !izin.buka && <div><dt>Buka kembali</dt><dd className="fi-small">{ALASAN.buka}</dd></div>}
                    <div><dt>Bagian lain</dt><dd><Link href={`/tutup-hari?tanggal=${tanggal}`}>Penutupan Hari</Link></dd></div>
                </dl>
            </div>
        </header>
    );

    if (!h) {
        return (
            <div className="fi-page">
                {kepala}
                {load.status === "galat" ? <ErrorState title="Data Kasir belum bisa ditampilkan" message={load.error} onRetry={muatUlang} />
                    : <><div className="fi-kcards">{[0, 1, 2, 3].map((i) => <div key={i} className="fi-kc"><Skeleton rows={2} label="Memuat ringkasan" /></div>)}</div>
                        <Skeleton rows={6} label="Membaca pelunasan Accurate dan setoran Kasir" /></>}
            </div>
        );
    }

    const L = h.incaso.lengkap;
    const belum = <small>belum terbaca · bukan nol</small>;
    const nSelisih = h.orang.filter((o) => o.status === "selisih" && !o.dijelaskan).length;
    const nBelum = h.orang.filter((o) => o.status === "belum_setor" && !o.dijelaskan).length;
    const nPerlu = h.orang.filter((o) => perluDijelaskan(o.status) && !o.dijelaskan).length;
    const kasusTerbuka = h.kasus.filter((k) => !k.selesai);
    const kpi: Array<[string, ReactNode, ReactNode, Tone?]> = [
        ["Laporan Sales", rp(h.total.laporan), <small key="l">{h.orang.filter((o) => o.laporan).length} orang melapor tertagih</small>],
        ["Pelunasan Incaso", L ? rp(h.total.pelunasan) : KOSONG, L ? <small>{h.orang.reduce((a, o) => a + (o.jumlahFaktur ?? 0), 0)} faktur · {h.orang.filter((o) => o.pelunasan && senDari(o.pelunasan)).length} orang</small> : belum],
        ["Setoran Kasir", rp(h.total.setoran), <small key="s">{h.orang.filter((o) => o.setoran).length} orang mencatat setoran</small>],
        ["Selisih", L ? `${nPerlu} belum dijelaskan` : KOSONG, L ? <small>{nSelisih} selisih · {nBelum} belum setor</small> : belum, L && nPerlu ? "neg" : undefined],
        ["Menunggu posting", L ? rp(h.total.menungguPosting) : KOSONG, L ? <small>{h.orang.filter((o) => o.status === "menunggu_posting").length} orang · Incaso belum input</small> : belum],
        ["Cocok", L ? `${h.total.klop} dari ${h.total.jumlahOrang}` : KOSONG, L ? <small>orang</small> : belum, "pos"],
        ["Tak teralokasi", L ? `${h.total.takTeralokasiBelumDijelaskan} belum dijelaskan` : KOSONG, L ? <small>{rp(h.total.takTeralokasi)}</small> : belum, L && h.total.takTeralokasiBelumDijelaskan ? "warn" : undefined],
        ["Non-kas", L ? rp(h.total.nonKas) : KOSONG, L ? <small>{h.nonKas?.length ?? 0} pelunasan · info</small> : belum],
    ];

    const baris = pilih === null ? null : h.orang.find((o) => o.orang === pilih) ?? null;
    const daftar = (
        <div className="grid gap-3">
            <Section title="Orang" subtitle={`${h.orang.length} orang`}>
                {h.orang.length === 0 ? (
                    L ? <EmptyState title={`Belum ada pelunasan Incaso untuk ${tanggalPanjang(tanggal)}`} message="Baris muncul per orang begitu Admin Incaso menginput pelunasan ke Accurate. Setoran tetap bisa dicatat lebih dulu lewat Catat setoran…." />
                        : <EmptyState title="Belum ada setoran tercatat" message="Pelunasan Incaso belum terbaca lengkap, jadi daftar ini belum tentu kosong. Setoran tetap bisa dicatat lewat Catat setoran…." />
                ) : (
                    <ul aria-label="Daftar orang" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                        {h.orang.map((o) => (
                            <li key={o.orang || "tanpa"}>
                                {/* Nilai utama = nominal yang dipersoalkan; tiga sumber sebaris di judul supaya baris bisa dibandingkan sekilas. */}
                                <ListItem current={pilih === o.orang} onClick={() => setPilih(o.orang)} nama={namaTampil(o)}
                                    amount={o.status === "klop" ? "Cocok" : o.beda === null ? KOSONG : rp(o.beda)}
                                    title={<><span className="block">Sales {o.laporan ? rp(o.laporan.total) : "tanpa laporan"}</span><span className="block">Kasir {o.setoran ? rp(o.setoran.total) : "belum setor"}</span><span className="block">Incaso {o.pelunasan === null ? "belum terbaca" : rp(o.pelunasan)}</span></>}
                                    meta={o.pelunasan === null ? "Faktur belum terbaca" : `${o.jumlahFaktur ?? 0} faktur`}
                                    badge={badgeOrang(o)} />
                            </li>
                        ))}
                    </ul>
                )}
            </Section>
            {(h.takTeralokasi?.length ?? 0) > 0 && (
                <Section title="Uang tak teralokasi" subtitle="uang pelunasan yang belum masuk ke faktur; wajib dijelaskan sebelum Tutup hari">
                    <ul className="fi-berkas" aria-label="Uang tak teralokasi">
                        {h.takTeralokasi!.map((e) => {
                            const catat = h.riwayat.penjelasan.filter((p) => p.jenis === "tak_teralokasi" && p.pelunasanId === e.pelunasanId).at(-1);
                            return (
                                <li key={`${e.pelunasanId}-${e.alasan}`}>
                                    <div className="fi-berkas-head">
                                        <b className="fi-mono">{e.nomor}</b>
                                        {e.dijelaskan ? <StatusBadge tone="info">Dijelaskan</StatusBadge> : <StatusBadge tone="warn">Belum dijelaskan</StatusBadge>}
                                        <span className="fi-spacer" /><b className="fi-tnum">{rp(e.sisa)}</b>
                                    </div>
                                    <span className="fi-small">{labelEmber(e)} · {labelMetode(e.metode)} {rp(e.chequeAmount)} · faktur {rp(e.jumlahInvoicePayment)}{e.orang.length ? ` · ${e.orang.map(namaTampil).join(", ")}` : ""}</span>
                                    {catat && <span className="fi-small fi-muted">“{catat.penjelasan}” oleh {catat.oleh}, {waktuWita(catat.pada)} WITA{catat.berlaku === false ? " (tidak berlaku lagi: angka berubah)" : ""}</span>}
                                    <div className="fi-btnrow">
                                        <Button disabled={Boolean(kunciJelaskan)} disabledReason={kunciJelaskan}
                                            onClick={() => setDialog({ jenis: "jelaskan", target: { jenis: "tak_teralokasi", pelunasanId: e.pelunasanId, alasan: e.alasan } })}>
                                            {e.dijelaskan ? "Jelaskan ulang…" : "Jelaskan…"}</Button>
                                        {kunciJelaskan && <span className="fi-small fi-why">{kunciJelaskan}</span>}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                </Section>
            )}
            {h.kasus.length > 0 && (
                <Section title="Kasus selisih" subtitle={`${kasusTerbuka.length} terbuka dari ${h.kasus.length}`}>
                    <DaftarKasus kasus={h.kasus} nama={(k) => h.orang.find((o) => o.orang === k)} />
                </Section>
            )}
            {(h.nonKas?.length ?? 0) > 0 && (
                <Section title="Non-kas" subtitle="pelunasan tanpa uang (retur dan ayat silang), tidak ikut dihitung">
                    <ul aria-label="Pelunasan non-kas" style={{ listStyle: "none", padding: 0, margin: 0 }}>
                        {h.nonKas!.map((x) => <li key={x.pelunasanId}><ListItem doc={x.nomor} amount={rp(x.chequeAmount)} meta={labelMetode(x.metode)} /></li>)}
                    </ul>
                </Section>
            )}
        </div>
    );

    const detail = baris
        ? <DetailOrang key={`${tanggal}:${baris.orang}`} h={h} b={baris} tanggal={tanggal} kunciSetoran={kunciSetoran} kunciJelaskan={kunciJelaskan}
            onSetoran={(ganti) => setDialog({ jenis: "setoran", orang: baris.orang, ganti })}
            onJelaskan={() => setDialog({ jenis: "jelaskan", target: { jenis: "selisih", orang: baris.orang } })} />
        : <EmptyState title="Pilih orang di daftar" message="Angka Sales, Kasir, dan Incaso, setoran yang diterima, rincian faktur, dan penjelasannya tampil di sini." />;

    const kunciDialog = dialog?.jenis === "tutup" ? kunciTutup : dialog?.jenis === "buka" ? (!izin.buka ? ALASAN.buka : kunciUmum)
        : dialog?.jenis === "hapus" ? (!izin.buka ? ALASAN.hapus : kunciUmum) : dialog?.jenis === "jelaskan" ? kunciJelaskan : kunciSetoran;
    const umum = { hari: h, tanggal, kunci: kunciDialog, kabar };

    return (
        <div className="fi-page">
            {kepala}
            {sukses && <MessageStrip tone="pos" onClose={() => setSukses(null)}>{sukses}</MessageStrip>}
            {tawar && tawar !== tanggal && (
                <MessageStrip tone="info" title={`Hari sudah berganti ke ${tanggalPanjang(tawar)}.`} onClose={() => setTawar(null)}>
                    Layar tetap di {tanggalPanjang(tanggal)} karena ada pekerjaan yang belum selesai.{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" onClick={() => pindahKe(tawar)}>Pindah ke hari ini</button>
                </MessageStrip>
            )}
            {ragu && (
                <MessageStrip tone="warn" title={`Hasil ${ragu.aksi} belum pasti.`} onClose={ragu.status === "selesai" ? () => setRagu(null) : undefined}>
                    Jawaban server tidak jelas, jadi belum tentu tersimpan. Jangan catat ulang dulu.{" "}
                    {ragu.status === "memeriksa" ? "Memuat ulang untuk memeriksa…"
                        : ragu.status === "selesai" ? <b>Hasil pemeriksaan: {ragu.teks}</b>
                            : <>Data belum bisa dimuat ulang untuk memeriksa ({ragu.teks}).{" "}
                                <button type="button" className="fi-btn fi-btn--tertiary" onClick={() => void periksaRagu(ragu.aksi, ragu.periksa)}>Periksa lagi</button></>}
                </MessageStrip>
            )}
            {proses && (
                <MessageStrip tone="info" title={proses.tujuan === "tutup" ? "Memuat ulang pelunasan sebelum Tutup hari." : "Memuat ulang pelunasan."}>
                    {proses.teks} · percobaan {proses.percobaan} dari {MAKS_SEGARKAN} (jeda {JEDA_SEGARKAN_MS / 1000} detik).{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" onClick={batalBaca}>Batal</button>
                </MessageStrip>
            )}
            {pesanBaca && <MessageStrip tone={pesanBaca.tone} onClose={() => setPesanBaca(null)}>{pesanBaca.teks}</MessageStrip>}
            {load.status === "galat" && (
                <MessageStrip tone="neg" title="Gagal memuat ulang.">
                    {load.error} Yang tampil adalah hasil sebelumnya; belum bisa mencatat apa pun. <button type="button" className="fi-btn fi-btn--tertiary" onClick={muatUlang}>Coba lagi</button>
                </MessageStrip>
            )}
            {!L && (
                <MessageStrip tone={h.incaso.sebab === "SESI_SINKRON" ? "neg" : "warn"} title="Angka Incaso belum terbaca.">
                    {h.incaso.pesan} Setoran tetap bisa dicatat; hari tidak bisa ditutup sampai pelunasan terbaca lengkap.
                </MessageStrip>
            )}
            {ditolak.length > 0 && (
                <MessageStrip tone="neg" title={`${ditolak.length} pelunasan tidak bisa dibaca:`}>
                    {ditolak.map((d) => `${d.nomor || `id ${d.id}`} (${d.pesan || SEBAB_BACA[d.sebab] || "sebab tidak dikenal"})`).join("; ")}. Perbaiki di Accurate; hari tidak bisa ditutup sampai terbaca.
                </MessageStrip>
            )}
            {hapusMassal && (
                <MessageStrip tone="warn" title={`${h.baca!.ditolak.length} pelunasan tidak ada lagi di Accurate:`}>
                    {h.baca!.ditolak.map((d) => d.nomor || `id ${d.id}`).join(", ")}. Belum dihapus dari Kasir; hari tidak bisa ditutup sampai dikonfirmasi.{" "}
                    {izin.buka
                        ? <Button variant="tertiary" disabled={Boolean(proses || kunciUmum)} disabledReason={kunciUmum ?? "Sedang membaca pelunasan"} onClick={() => setDialog({ jenis: "hapus" })}>Konfirmasi hapus…</Button>
                        : <b>{ALASAN.hapus}</b>}
                </MessageStrip>
            )}
            {h.hari.berubahSejakDitutup && (
                <MessageStrip tone="warn" title="Angka berubah sejak hari ditutup/terkunci.">Pelunasan Incaso diubah sesudahnya; hubungi OM bila hari perlu dibuka kembali.</MessageStrip>
            )}
            {/* Ponsel 360 px: dua kartu per baris dengan huruf judul 3 supaya Rupiah panjang tidak patah; ≥ 640 px kembali huruf judul 2. */}
            <div className="fi-kcards [--kc:9rem] [--kpi-font:var(--fs-title-3)] sm:[--kc:13rem] sm:[--kpi-font:var(--fs-title-2)]" role="group" aria-label="Ringkasan hari"
                style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, var(--kc)), 1fr))" }}>
                {kpi.map(([label, nilai, sub, tone]) => (
                    <div key={label} className="fi-kc" data-tone={tone} role="group" aria-label={label}><span>{label}</span><b style={{ font: "var(--kpi-font)", fontVariantNumeric: "tabular-nums" }}>{nilai}</b>{sub}</div>
                ))}
            </div>
            <FlexibleColumnLayout list={daftar} detail={detail} detailOpen={baris !== null} onBack={() => setPilih(null)} listLabel="Daftar orang dan uang" detailLabel="Rincian orang" />
            {/* Kaki memuat satu alasan (Tutup hari); alasan setoran yang berbeda tampil di sini supaya tetap terbaca di ponsel. */}
            {kunciSetoran && kunciSetoran !== kunciTutup && <p className="fi-small fi-why">Catat setoran: {kunciSetoran}</p>}
            <FooterToolbar message={kunciTutup ?? (!L ? "Angka Incaso belum terbaca; Tutup hari… memuat ulang pelunasan dulu."
                : `Cocok ${h.total.klop} dari ${h.total.jumlahOrang} · ${h.segarUntukTutup ? "siap ditutup" : "pelunasan akan dimuat ulang dulu sebelum ditutup"}`)}>
                <Button icon={<HandCoins className="fi-icon" aria-hidden />} disabled={Boolean(kunciSetoran)} disabledReason={kunciSetoran}
                    onClick={() => setDialog({ jenis: "setoran", orang: null })}>Catat setoran…</Button>
                <Button variant="primary" icon={<Lock className="fi-icon" aria-hidden />} disabled={Boolean(kunciTutup)} disabledReason={kunciTutup} onClick={mulaiTutup}>Tutup hari…</Button>
            </FooterToolbar>

            {dialog?.jenis === "setoran" && <DialogSetoran {...umum} orangAwal={dialog.orang} ganti={dialog.ganti} />}
            {dialog?.jenis === "jelaskan" && <DialogJelaskan {...umum} target={dialog.target} />}
            {dialog?.jenis === "tutup" && <DialogTutup {...umum} onBasi={() => { setDialog(null); void bacaPelunasan("tutup"); }} />}
            {dialog?.jenis === "buka" && <DialogBuka {...umum} />}
            {dialog?.jenis === "hapus" && <DialogHapus {...umum} onKonfirmasi={() => void bacaPelunasan("segarkan", { konfirmasiHapus: true })} />}
        </div>
    );
}

const METODE: Metode[] = ["CASH_OTHER", "BANK_TRANSFER", "BANK_CHEQUE"];
const SETOR: Record<Metode, "tunai" | "transfer" | "giro"> = { CASH_OTHER: "tunai", BANK_TRANSFER: "transfer", BANK_CHEQUE: "giro" };

/** Kalimat arti status (aturan P0.4), tanpa menghitung ulang di klien. */
function ARTI_STATUS(b: BarisOrang): string {
    const beda = b.beda === null ? "" : rp(b.beda).replace("−", "");
    if (b.status === null) return "Status tampil sesudah pelunasan Incaso terbaca lengkap.";
    if (b.status === "klop") return "Angka Sales, Kasir, dan Incaso cocok (setoran boleh dibulatkan ke atas ke Rp 100).";
    if (b.status === "metode_beda") return `Total cocok, tetapi ${beda} tercatat dengan metode atau bank berbeda. Hari tetap bisa ditutup; sesudah itu menjadi kasus untuk Finance.`;
    if (b.status === "menunggu_posting") {
        return `Setoran sama dengan laporan Sales; ${beda} belum diinput Incaso ke Accurate. Hari tetap bisa ditutup; menjadi kasus bila belum masuk sampai hari kerja berikutnya 20.00 WITA.${b.metodeBeda ? " Metode atau bank juga berbeda." : ""}`;
    }
    if (b.status === "belum_setor") return `Belum ada setoran Kasir, padahal ${beda} dilaporkan atau sudah diinput. Catat setoran atau jelaskan sebelum Tutup.`;
    if (b.status === "setoran_tanpa_pelunasan") return "Ada setoran tanpa laporan Sales dan tanpa pelunasan. Wajib dijelaskan sebelum Tutup.";
    return `Berbeda ${beda}. Periksa kolom yang tidak sama, lalu koreksi atau jelaskan sebelum Tutup.`;
}

/** Tabel Sales | Kasir | Incaso per metode + bank; "belum" tidak pernah ditulis 0. */
function TigaSumber({ b }: { b: BarisOrang }) {
    const angka = (t: string | null | undefined) => (t == null ? KOSONG : Number(t).toLocaleString("id-ID", { maximumFractionDigits: 2 }));
    const banks = [...new Set([...Object.keys(b.laporan?.bank ?? {}), ...Object.keys(b.setoranPerBank), ...Object.keys(b.pelunasanPerBank ?? {})])].sort();
    const isi: [string, string | null | undefined, string | null | undefined, string | null | undefined, "bank"?][] = METODE.flatMap((m) => [
        [labelMetode(m), b.laporan?.[SETOR[m]], b.setoran?.[SETOR[m]], b.pelunasanPerMetode && (b.pelunasanPerMetode[m] ?? "0")],
        ...(m === "BANK_TRANSFER" ? banks.map((x) => [x, b.laporan && (b.laporan.bank[x] ?? "0"), b.setoran && (b.setoranPerBank[x] ?? "0"),
            b.pelunasanPerBank && (b.pelunasanPerBank[x] ?? "0"), "bank"] as [string, string | null, string | null, string | null, "bank"]) : []),
    ]);
    return (
        <div className="overflow-x-auto max-sm:[--cell-px:6px]" tabIndex={0} role="region" aria-label="Tabel Sales, Kasir, dan Incaso">
            <table className="fi-table" aria-label="Sales, Kasir, dan Incaso per metode">
                <thead><tr><th scope="col">Metode</th>{["Sales", "Kasir", "Incaso"].map((x) => <th key={x} scope="col" style={{ textAlign: "end" }}>{x}</th>)}</tr></thead>
                <tbody>
                    {isi.map(([label, l, k, i, bank]) => (
                        <tr key={`${bank ?? ""}${label}`}>
                            <th scope="row" style={bank ? { paddingInlineStart: "1rem", fontWeight: 400 } : undefined}>{label}</th>
                            {[l, k, i].map((x, n) => <td key={n} className="fi-tnum" style={{ textAlign: "end" }}>{angka(x)}</td>)}
                        </tr>
                    ))}
                    <tr>
                        <th scope="row">Total</th>
                        {[b.laporan?.total, b.setoran?.total, b.pelunasan].map((x, n) => <td key={n} className="fi-tnum" style={{ textAlign: "end" }}><b>{angka(x)}</b></td>)}
                    </tr>
                </tbody>
            </table>
        </div>
    );
}

function DaftarKasus({ kasus, nama }: { kasus: KasusHari[]; nama?: (orang: string) => BarisOrang | undefined }) {
    return (
        <ul aria-label="Kasus selisih" style={{ listStyle: "none", padding: 0, margin: 0 }}>
            {kasus.map((k) => {
                const o = k.orang ? nama?.(k.orang) : undefined;
                return (
                    <li key={k.id}>
                        <ListItem href={`/kasus-kasir?nomor=${encodeURIComponent(k.nomor)}`} doc={k.nomor} amount={rp(k.nominal)}
                            title={`${LABEL_KASUS[k.jenis]}${o ? ` · ${namaTampil(o)}` : ""}`} meta={`Penanggung jawab ${LABEL_PIC[k.pic]}`}
                            badge={k.selesai ? <StatusBadge tone="pos">{k.selesai === "selesai" ? "Selesai" : "Selesai otomatis"}</StatusBadge> : <StatusBadge tone="warn">Terbuka</StatusBadge>} />
                    </li>
                );
            })}
        </ul>
    );
}

function DetailOrang({ h, b, tanggal, kunciSetoran, kunciJelaskan, onSetoran, onJelaskan }: {
    h: Hari; b: BarisOrang; tanggal: string; kunciSetoran?: string; kunciJelaskan?: string; onSetoran: (ganti?: string) => void; onJelaskan: () => void;
}) {
    const L = h.incaso.lengkap;
    const revisi = h.riwayat.setoran.filter((r) => r.orang === b.orang);
    const kodeRev = [...new Set(revisi.map((r) => r.kode))];
    const jelas = h.riwayat.penjelasan.filter((p) => p.jenis === "selisih" && p.orang === b.orang);
    const perluJelas = perluDijelaskan(b.status);
    const kasus = h.kasus.filter((k) => k.pelunasanId === null && k.orang === b.orang);

    return (
        <div className="grid gap-3 pb-4">
            <header className="fi-oph">
                <div className="fi-oph-title">
                    <h2 style={{ font: "var(--fs-title-1)", overflowWrap: "anywhere" }}>{namaTampil(b)}</h2>
                    {badgeOrang(b)}
                </div>
                <dl className="fi-attrs">
                    <div><dt>Laporan Sales</dt><dd>{b.laporan ? `${rp(b.laporan.total)} · ${b.laporan.kunjungan} kunjungan` : "tanpa laporan"}</dd></div>
                    <div><dt>Pelunasan Incaso</dt><dd>{b.pelunasan === null ? "belum terbaca" : `${rp(b.pelunasan)} · ${b.jumlahFaktur ?? 0} faktur`}</dd></div>
                    <div><dt>Setoran Kasir</dt><dd>{b.setoran ? rp(b.setoran.total) : "belum setor"}</dd></div>
                    <div><dt>Beda</dt><dd>{b.beda === null ? KOSONG : rp(b.beda)}</dd></div>
                    {b.kode.length > 1 && <div><dt>Kode digabung</dt><dd>{b.kode.join(", ")}</dd></div>}
                </dl>
            </header>
            <div className="grid gap-3 px-3">
                {(b.salesmanIdTakDikenal?.length ?? 0) > 0 && (
                    <MessageStrip tone="warn" title="Salesman faktur tak dikenal:">ID Accurate {b.salesmanIdTakDikenal!.join(", ")} belum ada di data pegawai; pelunasannya masuk Tanpa salesman.</MessageStrip>
                )}
                {b.orang === "" && (
                    <MessageStrip tone="info" title="Tanpa salesman.">Faktur yang dilunasi tidak punya salesman. Setoran tidak bisa dicatat untuk Tanpa salesman; jelaskan, atau perbaiki salesman faktur di Accurate.</MessageStrip>
                )}
                <Section title="Sales, Kasir, dan Incaso per metode" subtitle="dalam rupiah">
                    <TigaSumber b={b} />
                    <div className="fi-sect-in grid gap-2">
                        <p className="fi-small fi-muted">{ARTI_STATUS(b)}</p>
                        <div className="fi-btnrow">
                            {b.orang !== "" && (
                                <Button variant="primary" icon={<HandCoins className="fi-icon" aria-hidden />} disabled={Boolean(kunciSetoran)} disabledReason={kunciSetoran} onClick={() => onSetoran()}>
                                    {b.kejadian.length ? "Tambah setoran…" : "Catat setoran…"}</Button>
                            )}
                            {perluJelas && (
                                <Button disabled={Boolean(kunciJelaskan)} disabledReason={kunciJelaskan} onClick={onJelaskan}>{b.dijelaskan ? "Jelaskan ulang…" : "Jelaskan…"}</Button>
                            )}
                        </div>
                        {((b.orang !== "" && kunciSetoran) || (perluJelas && kunciJelaskan)) && (
                            <p className="fi-small fi-why">{b.orang !== "" && kunciSetoran ? kunciSetoran : kunciJelaskan}</p>
                        )}
                    </div>
                </Section>
                {b.kejadian.length > 0 && (
                    <Section title="Setoran diterima" subtitle={`${b.kejadian.length} kali`}>
                        <ul className="fi-berkas" aria-label="Setoran diterima">
                            {b.kejadian.map((k) => (
                                <li key={k.id}>
                                    <div className="fi-berkas-head"><b>{waktuWita(k.pada)} WITA</b><span className="fi-small">{k.oleh}</span><span className="fi-spacer" /><b className="fi-tnum">{rp(k.total)}</b></div>
                                    <span className="fi-small">
                                        {[Number(k.tunai) ? `Tunai ${rp(k.tunai)}` : "", Number(k.transfer) ? `Transfer ${rp(k.transfer)} ke ${k.bank ?? "bank belum dicatat"}` : "",
                                            Number(k.giro) ? `Giro ${rp(k.giro)}, BG ${k.giroNomor ?? KOSONG}, jatuh tempo ${k.giroJatuhTempo ? tanggalPanjang(k.giroJatuhTempo) : KOSONG}` : "",
                                            `Form ${k.noFormKasir ?? KOSONG}`, k.catatan ? `“${k.catatan}”` : ""].filter(Boolean).join(" · ")}
                                        {k.buktiUrl ? <> · <a href={k.buktiUrl} target="_blank" rel="noopener noreferrer">Lihat bukti</a></> : null}
                                    </span>
                                    <div className="fi-btnrow">
                                        <Button variant="tertiary" disabled={Boolean(kunciSetoran)} disabledReason={kunciSetoran} onClick={() => onSetoran(k.id)}>Koreksi…</Button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </Section>
                )}
                {kasus.length > 0 && <Section title="Kasus selisih" subtitle={`${kasus.length}`}><DaftarKasus kasus={kasus} /></Section>}
                {/* key = waktu muat hari: rincian dimuat ulang setiap kali hari dimuat ulang (tidak meminjam rincian lama). */}
                <RincianFaktur key={h.sekarang} tanggal={tanggal} orang={b.orang} lengkap={L} />
                <Section title="Riwayat revisi setoran" subtitle={`${revisi.length} revisi`}>
                    <div className="fi-sect-in grid gap-2">
                        {revisi.length === 0 ? <p className="fi-small fi-muted">Belum ada setoran tercatat.</p> : kodeRev.map((k) => (
                            <div key={k} className="grid gap-1">
                                <b className="fi-small">Kode {k}</b>
                                <ul className="fi-berkas">
                                    {revisi.filter((r) => r.kode === k).map((r) => (
                                        <li key={r.id} className="fi-small">
                                            Revisi {r.revisi}: Tunai {rp(r.tunai)} · Transfer {rp(r.transfer)} · Giro {rp(r.giro)} · total {rp(r.total)}
                                            {r.noFormKasir ? ` · Form ${r.noFormKasir}` : ""}{r.giroNomor ? ` · BG ${r.giroNomor}` : ""}
                                            {r.buktiUrl ? <> · <a href={r.buktiUrl} target="_blank" rel="noopener noreferrer">bukti</a></> : null}
                                            {r.catatan ? ` · “${r.catatan}”` : ""} · {r.oleh}, {waktuWita(r.pada)} WITA
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </div>
                </Section>
                <Section title="Penjelasan" subtitle={`${jelas.length}`}>
                    <div className="fi-sect-in grid gap-2">
                        {jelas.length === 0 ? <p className="fi-small fi-muted">Belum ada penjelasan.</p> : (
                            <ul className="fi-berkas">
                                {jelas.map((p) => p.jenis === "selisih" && (
                                    <li key={p.id} className="fi-small">
                                        “{p.penjelasan}” · {LABEL_TINDAK[p.tindakLanjut] ?? p.tindakLanjut} · {p.laporan === null ? "" : `laporan ${rp(p.laporan)} / `}setoran {rp(p.setoran)} / pelunasan {rp(p.pelunasan)} · {p.oleh}, {waktuWita(p.pada)} WITA{" "}
                                        {p.berlaku === true ? <StatusBadge tone="pos">Berlaku</StatusBadge> : p.berlaku === false ? <StatusBadge tone="warn">Tidak berlaku lagi (angka berubah)</StatusBadge> : null}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </Section>
            </div>
        </div>
    );
}

function RincianFaktur({ tanggal, orang, lengkap }: { tanggal: string; orang: string; lengkap: boolean }) {
    const [rinci, muatRinci] = useLoad(useCallback((): Promise<Load<Rincian>> =>
        (lengkap ? bacaRincian(tanggal, orang) : Promise.resolve({ status: "siap", data: null })), [tanggal, orang, lengkap]));
    return (
        <Section title="Rincian faktur" subtitle={lengkap ? undefined : "belum terbaca"}>
            <div className="fi-sect-in grid gap-2">
                {!lengkap ? <p className="fi-small fi-muted">Rincian faktur tampil sesudah pelunasan Incaso terbaca lengkap.</p>
                    : rinci.status === "galat" ? <ErrorState title="Rincian faktur gagal dimuat" message={rinci.error} onRetry={muatRinci} />
                        : rinci.status === "memuat" ? <Skeleton rows={3} label="Memuat rincian faktur" />
                            : !rinci.data || rinci.data.pelunasan.length === 0 ? <p className="fi-small fi-muted">Tidak ada pelunasan Incaso untuk orang ini.</p>
                                : (
                                    <ul className="fi-berkas" aria-label="Rincian faktur">
                                        {rinci.data.pelunasan.map((p) => (
                                            <li key={p.pelunasanId}>
                                                <div className="fi-berkas-head"><b className="fi-mono">{p.nomor}</b><span className="fi-small">{labelMetode(p.metode)}</span><span className="fi-spacer" /><b className="fi-tnum">{rp(p.bagian)}</b></div>
                                                {p.faktur.map((f) => <span key={f.fakturId} className="fi-small"><span className="fi-mono">{f.nomorFaktur ?? `faktur id ${f.fakturId}`}</span> · {rp(f.invoicePayment)}</span>)}
                                            </li>
                                        ))}
                                    </ul>
                                )}
            </div>
        </Section>
    );
}
