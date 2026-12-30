/*
 * Tujuan: Tab "Toko Baru (NOO)" Form Kontrol (owner 13 Okt 2026), satu layar per peran (hak dari server, `row.boleh`):
 *   salesman = pengajuan saya (status, alasan tolak, kode pelanggan, "Kunjungi hari ini");
 *   SPV tim / SM pengganti = menunggu persetujuan → rincian (foto toko, koordinat + peta, bendera GPS, NIK tersamar, "Lihat KTP"
 *     tercatat, wajib dibuka dulu) → Setujui (semua butir BUTIR_SPV; duplikat WAJIB centang "pemilik toko memang sama") / Tolak (alasan wajib);
 *   Tax (izin form_kontrol.noo_pajak, owner 29 Des 2026) = PeriksaKtp: foto KTP di samping isiannya, NIK diuraikan, salah ketik dibetulkan → teruskan / tolak;
 *   grup Admin (izin form_kontrol.noo_tautkan) = DaftarkanAccurate (kode, akhiran divisi, dan batas piutang dari server) → terdaftar, atau tolak; cadangan:
 *     hubungkan pelanggan yang telanjur didaftarkan langsung di Accurate. Manager/Admin Sales melihat tanpa KTP dan tanpa aksi.
 *   Galat memuat ulang TIDAK tampil sebagai kosong/hasil baru: strip galat + data sebelumnya ditandai + aksi dikunci.
 *   Daftar: status aktif selalu lengkap; selesai (terdaftar/ditolak) terpotong 300 terbaru → `selesaiTerpotong` diberitahukan.
 * Caller: ../FormKontrol.tsx (TAB.noo).
 * Dependensi: GET/POST /api/form-kontrol/noo/**, ./NooFormulir (DaftarSama), lib/toko-baru/aturan, ../shared (Scope, ambilFk), ../lapangan (kirimFk, GagalKirim), components/fiori/*,
 *   components/ui/Dialog, lib/form-kontrol/noo-aturan (LABEL_STATUS_NOO), lib/rekapan-nota/ui (tanggalPendek), lib/tampil (KOSONG, waktuWita).
 * Main Functions: TabNoo (default), RincianNoo, PeriksaKtp, DaftarkanAccurate, DialogKtp (selalu terpasang → fokus kembali ke "Lihat KTP"; isi KTP hanya selama terbuka).
 * Side Effects: HTTP baca/tulis di atas; clipboard (Salin). KTP lengkap hanya di memori selama dialog terbuka (dibuang saat ditutup).
 */
"use client";

import { useCallback, useContext, useId, useState, type ReactNode } from "react";
import { CheckCircle2, Copy, IdCard, Link2, MapPin, RefreshCw, Search, XCircle } from "lucide-react";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, Flow, KeyValues, ListItem, MessageStrip, Section, Skeleton, StatusBadge, type Tone, Nama } from "@/components/fiori/core";
import { namaSaja } from "@/lib/nama";
import { ConfirmDialog, FormField, useLoad, type Load } from "@/components/fiori/interactive";
import Dialog from "@/components/ui/Dialog";
import { BUTIR_SPV, BUTIR_TAX, LABEL_STATUS_NOO, butirLengkap, periksaNik, type StatusNoo } from "@/lib/form-kontrol/noo-aturan";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { KOSONG, waktuWita } from "@/lib/tampil";
import { GOLONGAN, KOTA, TERMIN, WILAYAH, awalanKode, bacaNik, type Tipe } from "@/lib/toko-baru/aturan";
import type { AjuanSama, TokoSama } from "@/lib/toko-baru/cek";
import { IzinFkCtx, NOO_BERUBAH, ambilFk, hariIniWita, type Scope } from "../shared";
import { GagalKirim, kirimFk } from "../lapangan";
import { DaftarSama } from "./NooFormulir";

type Boleh = { putuskan: boolean; /** Tahap SPV; Admin boleh menolak tanpa boleh menyetujui. */ tolak?: boolean; pajak: boolean; ktp: boolean; tautkan: boolean; kunjungi: boolean };
type Tahap = "spv" | "tax" | "admin";
type NooRingkas = {
    id: string; kode: string; salesCode: string; salesName: string | null; principle: string; branchName: string | null; tanggal: string;
    namaToko: string; alamat: string; status: StatusNoo; gpsFlag: string | null; duplikat: boolean; duplikatDengan: string | null; dibuatOlehNama: string | null;
    dibuatPada: string; diputuskanOlehNama: string | null; diputuskanPada: string | null; alasanTolak: string | null; customerNo: string | null;
    ditautkanOlehNama: string | null; ditautkanPada: string | null; boleh: Boleh;
    kota: string | null; pajakOlehNama: string | null; pajakPada: string | null; ditolakTahap: Tahap | null; ditolakOlehNama: string | null; ditolakPada: string | null;
};
type NooRinci = NooRingkas & {
    namaPemilik: string; noHp: string; namaKtp: string; nikTersamar: string; lat: number; lng: number; akurasi: number;
    alasanDuplikat: string | null; duplikatDikonfirmasi: boolean; fotoToko: string; mirip: string[]; alasanBeda: string | null;
};
type Batas = { limit: number; umur: number };
type Divisi = { nama: string; akhiran: string; TT: Batas; MT: Batas } | null;
type Saran = { id: number; customerNo: string; name: string; alamat: string | null; skor: number | null };
type Pembanding = { kode: string; namaToko: string; status: StatusNoo | null; salesCode: string | null; alamat: string | null; customerNo: string | null } | null;
type Rinci = { row: NooRinci; pembanding: Pembanding; saran: Saran[] | null; cari: string; serupa: { toko: TokoSama[]; ajuan: AjuanSama[] } | null; divisi: Divisi };
type Daftar = { rows: NooRingkas[]; selesaiTerpotong: boolean; batasSelesai: number };

/** Bendera GPS dari server (kode) dalam bahasa tugas; kode di luar daftar tidak ditampilkan mentah. */
const BENDERA_GPS: Record<string, string> = { akurasi_rendah: "akurasi rendah (> 1 km)", tanpa_lokasi: "tanpa lokasi", lokasi_bebas: "di luar lokasi toko (izin Admin)" };
const NADA: Record<StatusNoo, Tone> = { menunggu_spv: "warn", menunggu_tax: "warn", disetujui: "info", ditolak: "neg", terdaftar: "pos" };
const NAMA_TAHAP: Record<Tahap, string> = { spv: "SPV", tax: "Tax", admin: "Admin" };
/** Tahap yang sudah lewat, untuk Sales yang menunggu. Yang ditolak berhenti di tahap penolaknya. */
function langkahNoo(r: NooRingkas) {
    const kini = r.status === "terdaftar" ? 4 : r.status === "ditolak" ? { spv: 1, tax: 2, admin: 3 }[r.ditolakTahap ?? "spv"] : { menunggu_spv: 1, menunggu_tax: 2, disetujui: 3 }[r.status];
    return ["Diajukan", "SPV", "Tax", "Admin", "Terdaftar"].map((label, i) => ({ label, state: (i < kini || kini === 4 ? "done" : i === kini ? (r.status === "ditolak" ? "late" : "current") : "todo") as "done" | "late" | "current" | "todo" }));
}
const badge = (s: StatusNoo) => <StatusBadge tone={NADA[s]}>{LABEL_STATUS_NOO[s]}</StatusBadge>;

export default function TabNoo({ scope }: { scope: Scope }) {
    const salesman = Boolean(scope.salesCode);
    // Tax tidak memegang tim Sales: pengajuan yang masih di SPV memang tidak dikirim server ke sini.
    const tanpaTim = useContext(IzinFkCtx).has("form_kontrol.noo_pajak") && scope.allowedSalesCodes?.length === 0;
    const [pilihId, setPilihId] = useState<string | null>(null);
    const [load, muatUlang] = useLoad(useCallback(async (): Promise<Load<Daftar>> =>
        ambilFk("/api/form-kontrol/noo", (j) => ({ rows: (Array.isArray(j.rows) ? j.rows : []) as NooRingkas[], selesaiTerpotong: j.selesaiTerpotong === true,
            batasSelesai: Number(j.batasSelesai) || 300 }), "Daftar toko baru gagal dimuat."), []));
    const rows = load.data?.rows ?? [];

    const kelompok: [string, string, NooRingkas[]][] = salesman
        ? [["saya", "Pengajuan saya", rows]]
        : [
            ...(tanpaTim ? [] : [["menunggu", LABEL_STATUS_NOO.menunggu_spv, rows.filter((r) => r.status === "menunggu_spv")] as [string, string, NooRingkas[]]]),
            ["pajak", LABEL_STATUS_NOO.menunggu_tax, rows.filter((r) => r.status === "menunggu_tax")],
            ["disetujui", LABEL_STATUS_NOO.disetujui, rows.filter((r) => r.status === "disetujui")],
            ["selesai", "Terdaftar / ditolak", rows.filter((r) => r.status === "terdaftar" || r.status === "ditolak")],
        ];

    let daftar: ReactNode;
    if (load.status === "galat" && !load.data) daftar = <ErrorState title="Toko baru belum bisa ditampilkan" message={load.error} onRetry={muatUlang} />;
    else if (!load.data) daftar = <Skeleton rows={4} label="Memuat toko baru" />;
    else if (rows.length === 0) {
        daftar = <EmptyState title="Belum ada pengajuan toko baru" message={salesman
            ? "Ajukan toko yang belum ada di Accurate dari Rute hari ini → Toko baru (NOO)."
            : tanpaTim ? "Toko baru yang sudah disetujui SPV tampil di sini untuk diperiksa KTP-nya." : "Pengajuan dari salesman yang Anda pegang tampil di sini."} />;
    } else {
        daftar = (
            <div className="grid gap-4">
                {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
                {kelompok.map(([k, judul, isi]) => (
                    <Section key={k} title={judul} subtitle={`${isi.length} toko${(k === "selesai" || k === "saya") && load.data?.selesaiTerpotong ? ` (${load.data.batasSelesai} terbaru)` : ""}`}>
                        {(k === "selesai" || k === "saya") && load.data?.selesaiTerpotong && (
                            <p className="fi-small fi-muted" style={{ padding: "8px 16px 0" }}>
                                Hanya {load.data.batasSelesai} toko terdaftar/ditolak terbaru yang tampil. Yang masih menunggu tampil semua.
                            </p>
                        )}
                        {isi.length === 0 ? <p className="fi-small fi-muted" style={{ padding: "8px 16px" }}>Tidak ada.</p> : (
                            <ul aria-label={judul} style={{ listStyle: "none", padding: 0 }}>
                                {isi.map((r) => (
                                    <li key={r.id}>
                                        <ListItem onClick={() => setPilihId(r.id)} current={pilihId === r.id} nama={r.namaToko} title={r.kode}
                                            meta={[salesman ? null : namaSaja(r.salesName ?? r.salesCode), tanggalPendek(r.tanggal), r.duplikat ? "kemungkinan pemilik sama" : null,
                                                r.customerNo ? `pelanggan ${r.customerNo}` : null].filter(Boolean).join(" · ")}
                                            badge={badge(r.status)} />
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Section>
                ))}
            </div>
        );
    }

    return (
        <section className="grid gap-4" aria-label="Toko baru">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="grid gap-1">
                    <h2 className="fi-title-2">Toko baru (NOO)</h2>
                    <p className="fi-small fi-muted">Toko yang belum ada di Accurate diperiksa SPV, lalu Tax (KTP), lalu Admin mendaftarkannya. Sesudah itu order bisa dibuat.</p>
                </div>
                <Button icon={<RefreshCw className="fi-icon" aria-hidden />} busy={load.status === "memuat" && Boolean(load.data)} onClick={muatUlang}>Muat ulang</Button>
            </div>
            <FlexibleColumnLayout list={daftar} detailOpen={pilihId !== null} onBack={() => setPilihId(null)} listLabel="Daftar toko baru" detailLabel="Rincian toko baru"
                detail={pilihId ? <RincianNoo key={pilihId} id={pilihId} onBerubah={() => { muatUlang(); window.dispatchEvent(new Event(NOO_BERUBAH)); }} /> : <EmptyState title="Pilih toko baru" message="Rincian dan aksi tampil di sini." />} />
        </section>
    );
}

function Salin({ nilai, label }: { nilai: string; label: string }) {
    const [ok, setOk] = useState(false);
    return (
        <span className="inline-flex flex-wrap items-center gap-2">
            <span>{nilai}</span>
            <Button variant="tertiary" icon={<Copy className="fi-icon" aria-hidden />} aria-label={`Salin ${label}`}
                onClick={() => { void navigator.clipboard?.writeText(nilai).then(() => setOk(true), () => setOk(false)); }}>{ok ? "Disalin" : "Salin"}</Button>
        </span>
    );
}

function RincianNoo({ id, onBerubah }: { id: string; onBerubah: () => void }) {
    const [cari, setCari] = useState("");
    const [ketik, setKetik] = useState("");
    // `cari` ikut disimpan bersama hasilnya: label "Hasil …" selalu milik daftar yang sedang tampil (bukan ketikan terbaru yang belum/gagal dimuat).
    const [load, muatUlang] = useLoad(useCallback(async (): Promise<Load<Rinci>> =>
        ambilFk(`/api/form-kontrol/noo/${encodeURIComponent(id)}${cari ? `?${new URLSearchParams({ cari })}` : ""}`,
            (j) => ({ row: j.row as NooRinci, pembanding: (j.pembanding ?? null) as Pembanding, saran: (j.saran ?? null) as Saran[] | null, cari, serupa: (j.serupa ?? null) as Rinci["serupa"], divisi: (j.divisi ?? null) as Divisi }),
            "Rincian toko baru gagal dimuat."), [id, cari]), { pertahankan: true });
    const [dialog, setDialog] = useState<"setujui" | "tolak" | "tolak_tax" | "tolak_admin" | "tautkan" | null>(null);
    const [butir, setButir] = useState<string[]>([]);
    const [periksa, setPeriksa] = useState(false);
    const [beda, setBeda] = useState("");
    const [pemilikSama, setPemilikSama] = useState(false);
    const [pilih, setPilih] = useState<Saran | null>(null);
    const [ktpBuka, setKtpBuka] = useState(false);
    // Server memeriksa hal yang sama dari catatan `lihat_ktp`.
    const [ktpDilihat, setKtpDilihat] = useState(false);
    const [pesan, setPesan] = useState("");
    const [galat, setGalat] = useState("");
    const [fotoKe, setFotoKe] = useState(0);
    const [fotoGagal, setFotoGagal] = useState(false);

    if (!load.data) return load.status === "galat" ? <ErrorState title="Rincian belum bisa ditampilkan" message={load.error} onRetry={muatUlang} /> : <Skeleton rows={5} label="Memuat rincian" />;
    const { row: r, pembanding, saran, serupa, divisi } = load.data;
    const peta = `https://www.google.com/maps?q=${r.lat},${r.lng}`;
    // Data yang tampil BUKAN hasil terbaru (muat ulang gagal / sedang memuat) → aksi tulis dikunci, galat disebut terang.
    const usang = load.status === "galat";
    const kunciAksi = usang ? "Rincian gagal dimuat ulang; muat ulang dulu." : load.status === "memuat" ? "Memuat ulang rincian…" : undefined;

    async function kirim(isi: Record<string, unknown>, berhasil: string | ((j: Record<string, unknown>) => string), tombol: string) {
        let jawab: Record<string, unknown>;
        try {
            jawab = await kirimFk(`/api/form-kontrol/noo/${encodeURIComponent(id)}`, isi);
        } catch (e) {
            // Ditolak (mis. sudah diputuskan orang lain) atau tidak pasti → rincian & daftar dimuat ulang; dialog menampilkan kalimatnya.
            muatUlang(); onBerubah();
            throw e instanceof GagalKirim && e.tidakPasti
                ? new Error(`Jawaban server tidak jelas, jadi belum tentu tersimpan. Rincian dimuat ulang. Bila statusnya belum berubah, tekan ${tombol} lagi (aman, tidak tercatat dua kali).`)
                : e;
        }
        setDialog(null); setPeriksa(false); setPesan(typeof berhasil === "string" ? berhasil : berhasil(jawab)); setGalat(""); muatUlang(); onBerubah();
    }

    async function kunjungi() {
        setGalat(""); setPesan("");
        try {
            await kirimFk(`/api/form-kontrol/noo/${encodeURIComponent(id)}`, { aksi: "kunjungi", principle: r.principle }, { ulangAman: true });
            setPesan(`${r.namaToko} masuk kunjungan hari ini (bertanda NOO). Buka dari Rute hari ini.`);
        } catch (e) { setGalat(e instanceof Error ? e.message : "Gagal menambah kunjungan."); }
    }

    return (
        <div className="grid gap-4">
            {usang && (
                <MessageStrip tone="neg" title="Gagal memuat ulang rincian.">
                    {load.error} Yang tampil adalah hasil sebelumnya dan bisa sudah berubah. Tombol baru bisa dipakai sesudah berhasil dimuat ulang.{" "}
                    <button type="button" className="fi-btn fi-btn--tertiary" onClick={muatUlang}>Muat ulang</button>
                </MessageStrip>
            )}
            <div className="fi-panel grid gap-2">
                <div className="flex flex-wrap items-center gap-2">
                    <b className="fi-mono">{r.kode}</b>{badge(r.status)}
                    {r.duplikat && <StatusBadge tone="warn">Kemungkinan pemilik sama</StatusBadge>}
                </div>
                <h3 className="fi-title-3"><Nama>{r.namaToko}</Nama></h3>
                <Flow muat label="Tahap toko baru" steps={langkahNoo(r)} />
                {pesan && <MessageStrip tone="pos" onClose={() => setPesan("")}>{pesan}</MessageStrip>}
                {beda && <MessageStrip tone="warn" title="Periksa di Accurate.">{beda}</MessageStrip>}
                {galat && <MessageStrip tone="neg" title="Belum berhasil.">{galat}</MessageStrip>}
                {r.status === "ditolak" && <MessageStrip tone="neg" title={`Ditolak ${r.ditolakTahap ? NAMA_TAHAP[r.ditolakTahap] : ""}${r.ditolakOlehNama ? ` (${r.ditolakOlehNama})` : ""}.`}>{r.alasanTolak}</MessageStrip>}
                {r.status === "terdaftar" && <MessageStrip tone="pos" title={`Terdaftar sebagai ${r.customerNo}.`}>Order sudah bisa dibuat dengan kode ini, dan toko sudah masuk jadwal kunjungan Sales yang mengajukan.</MessageStrip>}
                {r.status === "menunggu_tax" && !r.boleh.pajak && <p className="fi-small fi-muted">Sudah disetujui SPV. Menunggu Tax memeriksa KTP.</p>}
                {r.status === "disetujui" && !r.boleh.tautkan && <p className="fi-small fi-muted">KTP sudah diperiksa. Menunggu Admin mendaftarkan toko ini di Accurate.</p>}
            </div>

            {r.duplikat && (
                <MessageStrip tone="warn" title={`KTP atau nomor HP sama dengan ${r.duplikatDengan ?? "toko lain"}.`}>
                    {pembanding ? `${pembanding.namaToko} (${pembanding.status ? `${LABEL_STATUS_NOO[pembanding.status]}, ${pembanding.salesCode}` : "pelanggan di Accurate"}${pembanding.status && pembanding.customerNo ? `, pelanggan ${pembanding.customerNo}` : ""})${pembanding.alamat ? ` · ${pembanding.alamat}` : ""}. ` : ""}
                    Sales menyatakan pemiliknya sama: {r.alasanDuplikat}
                    {r.duplikatDikonfirmasi && " · SPV sudah memastikan pemiliknya sama."}
                </MessageStrip>
            )}

            {(r.mirip.length > 0 || (serupa && serupa.toko.length + serupa.ajuan.length > 0)) && (
                <MessageStrip tone="warn" title="Tampak sama dengan toko lain.">
                    {r.alasanBeda ? `Sales menyatakan ini toko yang berbeda: ${r.alasanBeda}` : "Toko ini baru terlihat sesudah pengajuan dikirim, jadi Sales belum menjelaskannya."}
                    {serupa ? <DaftarSama sama={serupa} /> : ` Kode yang tampak sama: ${r.mirip.join(", ")}.`}
                </MessageStrip>
            )}

            <Section title="Toko & pemilik">
                <div className="fi-sect-in grid gap-3">
                    {fotoGagal ? (
                        <MessageStrip tone="warn" title="Foto toko gagal dimuat.">
                            Foto ada di pengajuan ini, tetapi belum bisa dimuat (sinyal atau server).{" "}
                            <button type="button" className="fi-btn fi-btn--tertiary" onClick={() => { setFotoGagal(false); setFotoKe((n) => n + 1); }}>Muat ulang foto</button>
                        </MessageStrip>
                    ) : (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={fotoKe} src={fotoKe ? `${r.fotoToko}?ulang=${fotoKe}` : r.fotoToko} alt={`Foto toko ${r.namaToko}`} onError={() => setFotoGagal(true)}
                            style={{ width: "100%", maxHeight: "14rem", objectFit: "cover", borderRadius: "var(--r-md)" }} />
                    )}
                    <KeyValues items={[
                        ["Nama toko", r.boleh.tautkan ? <Salin nilai={r.namaToko} label="nama toko" /> : r.namaToko],
                        ["Alamat", r.boleh.tautkan ? <Salin nilai={r.alamat} label="alamat" /> : r.alamat],
                        ["Kota", r.kota ?? KOSONG],
                        ["Pemilik", r.boleh.tautkan ? <Salin nilai={r.namaPemilik} label="nama pemilik" /> : r.namaPemilik],
                        ["No. HP pemilik", r.boleh.tautkan ? <Salin nilai={r.noHp} label="nomor HP" /> : <span className="fi-mono">{r.noHp}</span>],
                        ["Salesman", `${namaSaja(r.salesName ?? r.salesCode)} (${r.salesCode}) · ${r.principle}`],
                        ["Cabang", r.branchName ?? KOSONG],
                        ["Diajukan", `${waktuWita(r.dibuatPada)} WITA`],
                        ...([["Disetujui SPV", r.ditolakTahap === "spv" ? null : r.diputuskanPada, r.diputuskanOlehNama], ["KTP diperiksa Tax", r.ditolakTahap === "tax" ? null : r.pajakPada, r.pajakOlehNama], ["Ditolak", r.ditolakPada, r.ditolakOlehNama]] as const)
                            .flatMap(([label, pada, oleh]): [string, ReactNode][] => (pada ? [[label, `${oleh ?? KOSONG} · ${waktuWita(pada)} WITA`]] : [])),
                        ...(r.ditautkanPada ? [["Dihubungkan", `${r.ditautkanOlehNama ?? KOSONG} · ${r.customerNo}`] as [string, ReactNode]] : []),
                    ]} />
                </div>
            </Section>

            <Section title="Lokasi GPS">
                <div className="fi-sect-in grid gap-2">
                    <p className="fi-tnum">{r.lat.toFixed(6)}, {r.lng.toFixed(6)} · akurasi ± {Math.round(r.akurasi)} m</p>
                    {r.gpsFlag && <MessageStrip tone="warn" title="Catatan GPS:">{r.gpsFlag.split(",").map((f) => BENDERA_GPS[f] ?? "catatan tidak dikenal").join(", ")}</MessageStrip>}
                    <a className="fi-btn fi-btn--secondary" href={peta} target="_blank" rel="noopener noreferrer"><MapPin className="fi-icon" aria-hidden />Buka di peta</a>
                </div>
            </Section>

            <Section title="KTP pemilik" subtitle="data pribadi">
                <div className="fi-sect-in grid gap-2">
                    <KeyValues items={[["NIK", <span key="n" className="fi-mono">{r.nikTersamar}</span>], ["Nama sesuai KTP", r.namaKtp]]} />
                    {r.boleh.pajak ? (
                        <div className="fi-btnrow">
                            <Button variant="primary" icon={<IdCard className="fi-icon" aria-hidden />} disabled={Boolean(kunciAksi)} disabledReason={kunciAksi} onClick={() => setPeriksa(true)}>Periksa KTP</Button>
                            <Button icon={<XCircle className="fi-icon" aria-hidden />} disabled={Boolean(kunciAksi)} disabledReason={kunciAksi} onClick={() => setDialog("tolak_tax")}>Tolak…</Button>
                            <span className="fi-small fi-muted">Membuka KTP lengkap tercatat atas nama Anda.</span>
                        </div>
                    ) : r.boleh.ktp ? (
                        <div className="fi-btnrow">
                            <Button icon={<IdCard className="fi-icon" aria-hidden />} onClick={() => setKtpBuka(true)}>Lihat KTP</Button>
                            <span className="fi-small fi-muted">Membuka KTP lengkap tercatat atas nama Anda.</span>
                        </div>
                    ) : <p className="fi-small fi-muted">KTP lengkap hanya bisa dibuka SPV/SM tim, Tax, dan Admin.</p>}
                </div>
            </Section>

            {r.boleh.putuskan && (
                <Section title="Keputusan SPV">
                    <div className="fi-sect-in fi-btnrow">
                        <Button variant="primary" icon={<CheckCircle2 className="fi-icon" aria-hidden />} disabled={Boolean(kunciAksi) || !ktpDilihat} disabledReason={kunciAksi ?? "Buka Lihat KTP dulu"}
                            onClick={() => { setPemilikSama(false); setButir([]); setDialog("setujui"); }}>Setujui</Button>
                        <Button icon={<XCircle className="fi-icon" aria-hidden />} disabled={Boolean(kunciAksi)} disabledReason={kunciAksi} onClick={() => setDialog("tolak")}>Tolak…</Button>
                        {!ktpDilihat && !kunciAksi && <span className="fi-small fi-why">Buka Lihat KTP dulu, baru bisa menyetujui.</span>}
                    </div>
                </Section>
            )}

            {r.boleh.tolak && !r.boleh.putuskan && (
                <Section title="Menunggu SPV">
                    <div className="fi-sect-in grid gap-2">
                        <p className="fi-small">Hanya SPV atau SM Sales ini yang bisa menyetujui. Bila Sales ini belum punya SPV, isi dulu di tab Struktur Tim.</p>
                        <div className="fi-btnrow"><Button icon={<XCircle className="fi-icon" aria-hidden />} disabled={Boolean(kunciAksi)} disabledReason={kunciAksi} onClick={() => setDialog("tolak")}>Tolak…</Button></div>
                    </div>
                </Section>
            )}

            {r.boleh.kunjungi && (
                <div className="fi-btnrow"><Button disabled={Boolean(kunciAksi)} disabledReason={kunciAksi} onClick={() => void kunjungi()}>Kunjungi hari ini</Button></div>
            )}

            {r.boleh.tautkan && (
                <DaftarkanAccurate r={r} divisi={divisi} kunci={kunciAksi} onTolak={() => setDialog("tolak_admin")} onKirim={(isi) => kirim({ aksi: "daftarkan", ...isi }, (j) => {
                    const lain = Array.isArray(j.beda) ? j.beda as string[] : null;
                    setBeda(lain === null ? "Toko sudah terdaftar, tetapi isinya belum bisa dibaca ulang. Cek sekali di Accurate." : lain.length ? `Isian ini tersimpan berbeda dari yang dikirim: ${lain.join(", ")}. Betulkan di Accurate.` : "");
                    return `${r.kode} terdaftar di Accurate sebagai ${(j.row as { customerNo?: string } | undefined)?.customerNo ?? "pelanggan baru"}.`;
                }, "Daftarkan")} />
            )}
            {r.boleh.tautkan && (
                <Section title="Telanjur didaftarkan langsung di Accurate?" subtitle="hubungkan pelanggannya di sini">
                    <div className="fi-sect-in grid gap-3">
                        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setPilih(null); setCari(ketik.trim()); }}>
                            <FormField label="Cari nama atau kode pelanggan">
                                {(a) => <input {...a} className="fi-input" value={ketik} maxLength={80} onChange={(e) => setKetik(e.target.value)} />}
                            </FormField>
                            <Button type="submit" icon={<Search className="fi-icon" aria-hidden />}>Cari</Button>
                        </form>
                        {usang ? (
                            <p className="fi-small fi-why">{cari ? `Pencarian "${cari}" gagal dimuat` : "Saran pelanggan gagal dimuat"}. Itu bukan berarti pelanggan belum ada. Muat ulang atau cari lagi.</p>
                        ) : load.status === "memuat" ? <Skeleton rows={2} label="Mencari pelanggan" /> : (<>
                        <p className="fi-small">{load.data.cari ? `Hasil "${load.data.cari}" di cabang ${r.branchName ?? ""}:` : "Saran (pelanggan baru dengan nama/alamat mirip):"}</p>
                        {!saran?.length ? <p className="fi-small fi-muted">Belum ada pelanggan yang cocok. Bila baru didaftarkan, tunggu sebentar lalu muat ulang, atau cari kodenya.</p> : (
                            <div role="radiogroup" aria-label="Pelanggan untuk dihubungkan" className="grid gap-2">
                                {saran.map((s) => (
                                    <label key={s.id} className="flex items-start gap-2" style={{ minHeight: 44 }}>
                                        <input type="radio" name={`tautan-${id}`} checked={pilih?.id === s.id} onChange={() => setPilih(s)} style={{ width: 20, height: 20, marginTop: 2 }} />
                                        <span><b className="fi-mono">{s.customerNo}</b> {s.name}{s.alamat ? ` · ${s.alamat}` : ""}{s.skor != null ? ` · kemiripan ${Math.round(s.skor * 100)}%` : ""}</span>
                                    </label>
                                ))}
                            </div>
                        )}
                        </>)}
                        <div className="fi-btnrow">
                            <Button variant="primary" icon={<Link2 className="fi-icon" aria-hidden />} disabled={!pilih || Boolean(kunciAksi)} disabledReason={kunciAksi ?? "Pilih pelanggan dulu"}
                                onClick={() => setDialog("tautkan")}>Hubungkan…</Button>
                        </div>
                    </div>
                </Section>
            )}

            <ConfirmDialog open={dialog === "setujui"} onClose={() => setDialog(null)} title={`Setujui toko baru ${r.namaToko}?`}
                description="Berikutnya Tax memeriksa KTP, lalu Admin mendaftarkan toko ini di Accurate. Centang yang sudah Anda periksa."
                facts={[["Kode", r.kode], ["Salesman", r.salesName ?? r.salesCode], ["NIK", r.nikTersamar]]}
                confirmLabel="Setujui" alasanTerlihat
                confirmDisabled={!butirLengkap(BUTIR_SPV, butir) ? "Centang semua yang sudah diperiksa" : r.duplikat && !pemilikSama ? "Centang konfirmasi pemilik sama dulu" : undefined}
                onConfirm={() => kirim({ aksi: "setujui", butir, konfirmasiPemilikSama: pemilikSama }, `${r.kode} disetujui, diteruskan ke Tax.`, "Setujui")}>
                <Centang butir={BUTIR_SPV} isi={butir} ubah={setButir} />
                {r.duplikat && (
                    <label className="flex items-start gap-2" style={{ minHeight: 44 }}>
                        <input type="checkbox" checked={pemilikSama} onChange={(e) => setPemilikSama(e.target.checked)} style={{ width: 22, height: 22, marginTop: 2 }} />
                        <span>Pemilik toko memang sama dengan {r.duplikatDengan ?? "pengajuan lain"} (KTP atau nomor HP yang sama sudah saya periksa).</span>
                    </label>
                )}
            </ConfirmDialog>
            <ConfirmDialog open={dialog === "tolak" || dialog === "tolak_tax" || dialog === "tolak_admin"} onClose={() => setDialog(null)} title={`Tolak toko baru ${r.namaToko}?`} tone="negative"
                description="Salesman melihat alasan ini. Penolakan tidak bisa diubah. Salesman bisa mengajukan toko baru lagi bila perlu."
                reason={{ label: "Alasan penolakan", min: 5, placeholder: dialog === "tolak_tax" ? "mis. foto KTP buram, foto ulang" : "mis. lokasi tidak sesuai foto" }} confirmLabel="Tolak"
                onConfirm={(alasan) => kirim({ aksi: dialog, alasan }, `${r.kode} ditolak.`, "Tolak")} />
            <ConfirmDialog open={dialog === "tautkan" && Boolean(pilih)} onClose={() => setDialog(null)} title={`Hubungkan ${r.kode} ke ${pilih?.customerNo ?? ""}?`}
                description="Status menjadi terdaftar. Satu pelanggan Accurate hanya untuk satu toko baru, dan ini tidak bisa dibatalkan dari layar ini."
                facts={[["Toko baru", `${r.kode} · ${r.namaToko}`], ["Pelanggan", `${pilih?.customerNo ?? ""} · ${pilih?.name ?? ""}`], ["Cabang", r.branchName ?? KOSONG]]}
                confirmLabel="Hubungkan" onConfirm={() => kirim({ aksi: "tautkan", customerId: pilih?.id }, `${r.kode} terdaftar sebagai ${pilih?.customerNo}.`, "Hubungkan")} />
            <DialogKtp open={ktpBuka} id={id} kode={r.kode} onClose={() => setKtpBuka(false)} onTerbuka={() => setKtpDilihat(true)} />
            <PeriksaKtp open={periksa} r={r} onClose={() => setPeriksa(false)} onTeruskan={(isi) => kirim({ aksi: "setujui_tax", ...isi }, `KTP ${r.kode} sesuai, diteruskan ke Admin.`, "Teruskan ke Admin")} />
        </div>
    );
}

function Centang({ butir, isi, ubah }: { butir: Record<string, string>; isi: string[]; ubah: (v: string[]) => void }) {
    return <>{Object.entries(butir).map(([k, label]) => (
        <label key={k} className="flex items-start gap-2" style={{ minHeight: 44 }}>
            <input type="checkbox" checked={isi.includes(k)} onChange={(e) => ubah(e.target.checked ? [...isi, k] : isi.filter((x) => x !== k))} style={{ width: 22, height: 22, marginTop: 2 }} />
            <span>{label}</span>
        </label>
    ))}</>;
}

const rupiah = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;
type IsianAdmin = { nama: string; alamat: string; kota: string; tipe: Tipe; golongan: string; wilayah: string; termin: string };
/** Admin memeriksa lalu mendaftarkan ke Accurate. Kode, akhiran divisi, limit, dan umur piutang ditentukan server; di sini hanya ditampilkan. */
function DaftarkanAccurate({ r, divisi, kunci, onKirim, onTolak }: { r: NooRinci; divisi: Divisi; kunci?: string; onKirim: (isi: IsianAdmin) => Promise<void>; onTolak: () => void }) {
    const [isi, setIsi] = useState<IsianAdmin>({ nama: r.namaToko.toUpperCase(), alamat: r.alamat.toUpperCase(), kota: r.kota ?? "", tipe: "TT", golongan: "", wilayah: "", termin: "" });
    const [tanya, setTanya] = useState(false);
    const ubah = (k: keyof IsianAdmin) => (e: { target: { value: string } }) => setIsi((p) => ({ ...p, [k]: e.target.value }));
    const alasan = kunci ?? (!divisi ? "Akhiran kode divisi ini belum bisa dipastikan. Daftarkan langsung di Accurate, lalu hubungkan di bawah." : isi.nama.trim().length < 3 ? "Isi nama toko" : isi.alamat.trim().length < 5 ? "Isi alamat toko"
        : !isi.kota ? "Pilih kota atau kabupaten" : !isi.termin ? "Pilih termin pembayaran" : Boolean(isi.golongan) !== Boolean(isi.wilayah) ? "Golongan dan wilayah diisi dua-duanya, atau dikosongkan dua-duanya" : undefined);
    const pilihan = (label: string, k: keyof IsianAdmin, daftar: readonly string[], kosong: string, wajib = true) => (
        <FormField label={label} required={wajib}>{(a) => <select {...a} className="fi-input" value={isi[k]} onChange={ubah(k)}><option value="">{kosong}</option>{daftar.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
    );
    const batas = divisi?.[isi.tipe], kode = `C-${awalanKode(isi.nama)}… ${divisi?.akhiran ?? ""}`.trim();
    return (
        <Section title="Daftarkan ke Accurate" subtitle={`divisi ${divisi?.nama ?? r.branchName ?? KOSONG}`}>
            <div className="fi-sect-in grid gap-3">
                <FormField label="Nama di Accurate" required help="Kode toko ditambahkan otomatis di belakang nama.">{(a) => <input {...a} className="fi-input" value={isi.nama} maxLength={100} autoComplete="off" onChange={ubah("nama")} />}</FormField>
                <FormField label="Alamat di Accurate" required>{(a) => <textarea {...a} className="fi-input" rows={2} value={isi.alamat} maxLength={300} onChange={ubah("alamat")} />}</FormField>
                {pilihan("Kota atau kabupaten", "kota", KOTA, "Pilih kota atau kabupaten")}
                <FormField label="Tipe toko" required>{(a) => <select {...a} className="fi-input" value={isi.tipe} onChange={ubah("tipe")}><option value="TT">TT, toko biasa</option><option value="MT">MT, toko modern</option></select>}</FormField>
                {pilihan("Termin", "termin", TERMIN, "Pilih termin")}
                {pilihan("Golongan toko", "golongan", GOLONGAN, "Tidak diisi", false)}
                {pilihan("Wilayah", "wilayah", WILAYAH, "Tidak diisi", false)}
                {batas && <p className="fi-small fi-muted">Limit {rupiah(batas.limit)} dan umur piutang {batas.umur} hari mengikuti pelanggan baru di divisi ini. Bila perlu berbeda, ubah di Accurate sesudah terdaftar.</p>}
                <div className="fi-btnrow">
                    <Button variant="primary" icon={<CheckCircle2 className="fi-icon" aria-hidden />} disabled={Boolean(alasan)} disabledReason={alasan} onClick={() => setTanya(true)}>Daftarkan…</Button>
                    <Button icon={<XCircle className="fi-icon" aria-hidden />} disabled={Boolean(kunci)} disabledReason={kunci} onClick={onTolak}>Tolak…</Button>
                </div>
                {alasan && <p className="fi-small fi-why">{alasan}</p>}
            </div>
            <ConfirmDialog open={tanya} onClose={() => setTanya(false)} title={`Daftarkan ${r.namaToko} ke Accurate?`}
                description="Pelanggan baru dibuat di Accurate dan tidak bisa dibatalkan dari sini. Toko langsung masuk jadwal kunjungan Sales yang mengajukan."
                facts={[["Kode", `${kode}, nomornya urut otomatis`], ["Divisi", divisi?.nama ?? KOSONG], ["Nama", isi.nama], ["Alamat", `${isi.alamat}, ${isi.kota}`], ["Tipe dan termin", `${isi.tipe}, ${isi.termin}`],
                    ["Limit", batas ? `${rupiah(batas.limit)}, ${batas.umur} hari` : KOSONG], ["NIK", r.nikTersamar]]}
                confirmLabel="Daftarkan" onConfirm={async () => { await onKirim(isi); setTanya(false); }} />
        </Section>
    );
}

/** Tax: foto KTP dan isiannya berdampingan. Isinya (POST ktp tercatat) hanya ada selama dialog terbuka. */
function PeriksaKtp({ open, r, onClose, onTeruskan }: { open: boolean; r: NooRinci; onClose: () => void; onTeruskan: (isi: { nik: string; namaKtp: string; alamatKtp: string; butir: string[] }) => Promise<void> }) {
    const judul = useId();
    return (
        <Dialog open={open} onClose={onClose} labelledBy={judul} className="fi-dialog">
            <header><div><h2 id={judul}>Periksa KTP {r.namaToko}</h2></div></header>
            {open && <IsiKtp id={r.id} kode={r.kode} kaki={(k) => <IsianTax awal={k} onClose={onClose} onTeruskan={onTeruskan} />} onClose={onClose} />}
        </Dialog>
    );
}
type Ktp = { nik: string; namaKtp: string; alamatKtp: string; foto: string };
function IsianTax({ awal, onClose, onTeruskan }: { awal: Ktp; onClose: () => void; onTeruskan: (isi: { nik: string; namaKtp: string; alamatKtp: string; butir: string[] }) => Promise<void> }) {
    const [isi, setIsi] = useState({ nik: awal.nik, namaKtp: awal.namaKtp, alamatKtp: awal.alamatKtp });
    const [butir, setButir] = useState<string[]>([]);
    const [sibuk, setSibuk] = useState(false);
    const [galat, setGalat] = useState("");
    const nik = periksaNik(isi.nik), baca = nik ? bacaNik(nik, hariIniWita()) : null;
    const ubah = (k: keyof typeof isi) => (e: { target: { value: string } }) => { setIsi((p) => ({ ...p, [k]: e.target.value })); setButir([]); setGalat(""); };
    const alasan = !nik ? "NIK harus tepat 16 angka" : !isi.namaKtp.trim() || !isi.alamatKtp.trim() ? "Isi nama dan alamat sesuai KTP" : !butirLengkap(BUTIR_TAX, butir) ? "Centang semua yang sudah diperiksa" : undefined;
    async function teruskan() {
        setSibuk(true); setGalat("");
        try { await onTeruskan({ ...isi, butir }); } catch (e) { setGalat(e instanceof Error ? e.message : "Belum tersimpan."); } finally { setSibuk(false); }
    }
    return (
        <>
            <p className="fi-small fi-muted">Cocokkan dengan foto. Bila Sales salah ketik, betulkan di sini.</p>
            <FormField label="NIK" required error={nik ? undefined : "NIK harus tepat 16 angka"}>{(a) => <input {...a} className="fi-input fi-mono" inputMode="numeric" autoComplete="off" value={isi.nik} maxLength={19} onChange={ubah("nik")} />}</FormField>
            {baca && <p className="fi-small">Menurut NIK: {[baca.kelamin, baca.lahir ? `lahir ${baca.lahir}` : null, baca.sulsel ? "terdaftar di Sulawesi Selatan" : "bukan dari Sulawesi Selatan"].filter(Boolean).join(", ")}. Samakan dengan fotonya.</p>}
            {baca && baca.janggal.length > 0 && <MessageStrip tone="warn" title="Susunan NIK janggal.">{baca.janggal.join(" ")}</MessageStrip>}
            <FormField label="Nama sesuai KTP" required>{(a) => <input {...a} className="fi-input" autoComplete="off" value={isi.namaKtp} maxLength={120} onChange={ubah("namaKtp")} />}</FormField>
            <FormField label="Alamat sesuai KTP" required>{(a) => <textarea {...a} className="fi-input" rows={2} autoComplete="off" value={isi.alamatKtp} maxLength={300} onChange={ubah("alamatKtp")} />}</FormField>
            <Centang butir={BUTIR_TAX} isi={butir} ubah={setButir} />
            <p className="fi-small fi-muted">Aplikasi mengecek apakah KTP ini sudah dipakai toko lain di Accurate. Sah atau tidaknya di Dukcapil tidak bisa dicek dari sini.</p>
            {galat && <MessageStrip tone="neg" title="Belum diteruskan.">{galat}</MessageStrip>}
            <div className="fi-btnrow">
                <Button variant="primary" busy={sibuk} disabled={Boolean(alasan)} disabledReason={alasan} onClick={() => void teruskan()}>Teruskan ke Admin</Button>
                <Button disabled={sibuk} onClick={onClose}>Tutup</Button>
            </div>
            {alasan && <p className="fi-small fi-why">{alasan}</p>}
        </>
    );
}

/**
 * "Lihat KTP": `<dialog>` SELALU terpasang (close() pada node tersambung → fokus kembali ke tombol "Lihat KTP"); isinya
 * (satu POST — server mencatat audit lebih dulu — lalu NIK + foto) hanya terpasang selama terbuka, jadi KTP hilang dari DOM/state saat ditutup.
 */
function DialogKtp({ open, id, kode, onClose, onTerbuka }: { open: boolean; id: string; kode: string; onClose: () => void; onTerbuka: () => void }) {
    const judul = useId();
    return (
        <Dialog open={open} onClose={onClose} labelledBy={judul} className="fi-dialog">
            <header><div><h2 id={judul}>KTP {kode}</h2></div></header>
            {open && <IsiKtp id={id} kode={kode} onTerbuka={onTerbuka} />}
            <footer><Button onClick={onClose}>Tutup</Button></footer>
        </Dialog>
    );
}

function IsiKtp({ id, kode, kaki, onClose, onTerbuka }: { id: string; kode: string; kaki?: (k: Ktp) => ReactNode; onClose?: () => void; onTerbuka?: () => void }) {
    const [load] = useLoad(useCallback(async (): Promise<Load<Ktp>> => {
        try {
            const res = await fetch(`/api/form-kontrol/noo/${encodeURIComponent(id)}/ktp`, { method: "POST", cache: "no-store" });
            const j = await res.json().catch(() => null) as Record<string, unknown> | null;
            if (res.ok && j && typeof j.nik === "string") return { status: "siap", data: { nik: j.nik, namaKtp: String(j.namaKtp ?? ""), alamatKtp: String(j.alamatKtp ?? ""), foto: String(j.foto ?? "") } };
            return { status: "galat", error: typeof j?.error === "string" && j.kode ? j.error : res.status === 403 ? "Akun Anda tidak berhak membuka KTP ini." : "KTP gagal dibuka." };
        } catch { return { status: "galat", error: "Server tidak menjawab. Periksa sinyal, lalu buka lagi." }; }
    }, [id]));
    return (
            <div className="fi-dialog-body grid gap-3">
                {load.status === "memuat" && <Skeleton rows={3} label="Membuka KTP" />}
                {load.status === "galat" && <MessageStrip tone="neg" title="KTP tidak dibuka.">{load.error}</MessageStrip>}
                {!load.data && onClose && <div className="fi-btnrow"><Button onClick={onClose}>Tutup</Button></div>}
                {load.data && (
                    <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img onLoad={onTerbuka} src={load.data.foto} alt={`Foto KTP ${kode}`} style={{ width: "100%", borderRadius: "var(--r-md)" }} />
                        {kaki ? kaki(load.data) : <KeyValues items={[["NIK", <span key="n" className="fi-mono">{load.data.nik}</span>], ["Nama sesuai KTP", load.data.namaKtp], ["Alamat sesuai KTP", load.data.alamatKtp || KOSONG]]} />}
                        <p className="fi-small fi-muted">Nama Anda tercatat sebagai yang membuka KTP ini. Jangan memotret atau membagikan layar ini.</p>
                    </>
                )}
            </div>
    );
}
