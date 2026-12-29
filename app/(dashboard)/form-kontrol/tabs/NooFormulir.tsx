/*
 * Tujuan: Formulir NOO salesman (toko baru yang BELUM ada di Accurate, owner 13 Okt 2026) di Rute hari ini, 390 px dulu. Owner 29 Des 2026, dua bagian:
 *   (1) toko (nama, alamat, kota, No. HP pemilik, lokasi GPS wajib, foto) → "Periksa toko": toko yang tampak sama ditunjukkan dan bisa langsung dikunjungi,
 *   atau dinyatakan berbeda beserta alasannya; (2) pemilik dan KTP → kunjungan hari ini bertanda NOO, menunggu SPV. KTP/HP yang sudah dipakai toko lain → 409;
 *   salesman menyatakan pemiliknya memang sama + alasan.
 * Caller: ./TabAo.tsx (TambahNoo, di bawah Kunjungan luar rute).
 * Dependensi: POST /api/form-kontrol/noo (multipart), /noo/periksa, /luar-rute, components/form-kontrol/camera-capture, lib/form-kontrol/location (ambilLokasi),
 *   lib/form-kontrol/noo-aturan (galatIsianNoo), lib/toko-baru/aturan (KOTA), ../lapangan (ambilJson, PESAN_SINYAL, sebabGagal), components/fiori/*.
 * Main Functions: TambahNoo, DaftarSama, useJagaPindah.
 * Side Effects: kamera + izin lokasi peramban; HTTP POST multipart. id pengajuan (UUID) dibuat sekali per isian → kirim ulang sesudah jawaban
 *   tidak pasti = baris yang sama di server (isian diubah sesudahnya = 409 ID_BEDA_ISI). Foto diperkecil di ponsel (≤ 1600 px JPEG) sebelum
 *   dikirim. Isian hanya di memori layar ini — TIDAK disimpan ke storage; selama formulir terisi, klik tautan ke halaman/tab lain DAN tombol
 *   Kembali peramban dicegat dan ditanya dulu; tombol Batal pada formulir terisi memakai dialog yang sama. Galat per isian (aria-invalid + pesan di bawah isian) sesudah isian disentuh.
 */
"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Camera, LocateFixed, Store } from "lucide-react";
import { Button, MessageStrip, Section } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useUnsavedGuard } from "@/components/fiori/interactive";
import CameraCapture from "@/components/form-kontrol/camera-capture";
import { ambilLokasi, type GalatLokasi, type GeoCoords } from "@/lib/form-kontrol/location";
import { LABEL_STATUS_NOO, galatIsianNoo } from "@/lib/form-kontrol/noo-aturan";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { KOTA } from "@/lib/toko-baru/aturan";
import type { AjuanSama, TokoSama } from "@/lib/toko-baru/cek";
import { PESAN_SINYAL, ambilJson, kirimFk, sebabGagal } from "../lapangan";

type Teks = { namaToko: string; alamat: string; kota: string; noHp: string; namaPemilik: string; nik: string; namaKtp: string; alamatKtp: string };
const KOSONG: Teks = { namaToko: "", alamat: "", kota: "", noHp: "", namaPemilik: "", nik: "", namaKtp: "", alamatKtp: "" };
type Pembanding = { milik: { kode: string; namaToko: string; cocok: string[] }[]; pelanggan: { kode: string; nama: string }[]; lain: { cocok: string[] }[] };
type Sama = { toko: TokoSama[]; ajuan: AjuanSama[] };
// Urutan isian DI LAYAR (atas → bawah): galat pertama yang disebut di bawah tombol = isian salah paling atas. Bagian toko dulu, lalu pemilik dan KTP.
const LAYAR_TOKO = ["namaToko", "alamat", "kota", "noHp", "gps", "fotoToko"] as const;
const LAYAR_PEMILIK = ["namaPemilik", "nik", "namaKtp", "alamatKtp", "fotoKtp"] as const;
type KunciLayar = (typeof LAYAR_TOKO)[number] | (typeof LAYAR_PEMILIK)[number];
const larik = <T,>(v: unknown) => (Array.isArray(v) ? v : []) as T[];
const bacaSama = (d: Record<string, unknown>): Sama => ({ toko: larik(d.toko), ajuan: larik(d.ajuan) });

/**
 * Selama `kotor`, (1) klik tautan ke halaman/tab lain (tab Form Kontrol, menu samping) dicegat SEBELUM Next berpindah
 * (capture di document) dan (2) tombol Kembali peramban/Android dicegat lewat satu entri riwayat penjaga (`pushState`, salinan state Next
 * supaya router tetap mengenalinya) + `popstate` → dialog "Buang isian?" yang sama. "Buang" mengulang klik tautan yang sama (perilaku Link asli,
 * termasuk replace) atau mundur sekali lagi; "Tetap di sini" sesudah Kembali memasang penjaga lagi. Formulir tersimpan/dibuang (kotor → false)
 * = penjaga dilepas dengan mundur satu langkah, kecuali sedang meninggalkan halaman.
 */
export function useJagaPindah(kotor: boolean) {
    const [tujuan, setTujuan] = useState<HTMLAnchorElement | "kembali" | null>(null);
    const lepas = useRef(false);
    const pergi = useRef(false);
    // "Buang" sesudah Kembali: beforeunload (useUnsavedGuard) dimatikan dulu lewat render ini, BARU mundur (efek di bawah).
    const [meninggalkan, setMeninggalkan] = useState(false);
    useEffect(() => { if (meninggalkan) history.back(); }, [meninggalkan]);
    useEffect(() => {
        if (!kotor) return;
        const cegat = (e: MouseEvent) => {
            if (lepas.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            const a = (e.target instanceof Element ? e.target.closest("a[href]") : null) as HTMLAnchorElement | null;
            if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
            const u = new URL(a.href, location.href);
            if (u.origin !== location.origin || (u.pathname === location.pathname && u.search === location.search)) return;
            e.preventDefault();
            e.stopPropagation();
            setTujuan(a);
        };
        const pasangPenjaga = () => history.pushState({ ...(history.state ?? {}), nooJaga: true }, "", location.href);
        // Kembali dari entri penjaga → mendarat di entri asli (URL sama): tanya dulu; pengguna belum pindah halaman.
        const kembali = () => { if (!lepas.current) setTujuan("kembali"); };
        pergi.current = false;
        pasangPenjaga();
        document.addEventListener("click", cegat, true);
        window.addEventListener("popstate", kembali);
        return () => {
            document.removeEventListener("click", cegat, true);
            window.removeEventListener("popstate", kembali);
            // Masih di entri penjaga (tersimpan/dibuang di halaman ini) → lepas penjaga supaya Kembali berikutnya tidak "diam".
            if (!pergi.current && (history.state as { nooJaga?: boolean } | null)?.nooJaga) history.back();
        };
    }, [kotor]);
    return {
        tujuan,
        meninggalkan,
        tetap: () => {
            if (tujuan === "kembali") history.pushState({ ...(history.state ?? {}), nooJaga: true }, "", location.href);
            setTujuan(null);
        },
        pindah: () => {
            const a = tujuan;
            setTujuan(null);
            if (!a) return;
            pergi.current = true;
            lepas.current = true;
            if (a === "kembali") { setMeninggalkan(true); return; }
            if (!a.isConnected) { location.assign(a.href); return; }
            try { a.click(); } finally { lepas.current = false; }
        },
    };
}

export const PESAN_LOKASI: Record<GalatLokasi, string> = {
    ditolak: "Izin lokasi ditolak. Nyalakan: ketuk ikon gembok/info di samping alamat web → Izin situs → Lokasi → Izinkan, pastikan GPS ponsel menyala, lalu ketuk Ambil lokasi lagi.",
    tidak_tersedia: "Lokasi belum terbaca. Nyalakan GPS/Lokasi ponsel (mode akurasi tinggi), pindah ke tempat terbuka, lalu ambil lagi.",
    waktu_habis: "Lokasi belum terbaca juga. Pastikan GPS menyala, pindah ke tempat terbuka, lalu ambil lagi.",
    tidak_didukung: "Browser ini tidak bisa membaca lokasi. Buka lewat Chrome atau Edge terbaru di ponsel.",
};

// ponytail: perkecil di ponsel lewat canvas (≤ 1600 px, JPEG 0.85) supaya dua foto muat ≤ 5 MB tiap berkas di sinyal lemah; server tetap
//   mengolah ulang (sharp). Peramban tanpa createImageBitmap = kirim apa adanya (server menolak > 5 MB dengan kalimat jelas).
async function kecilkan(b: Blob): Promise<Blob> {
    if (typeof createImageBitmap === "undefined") return b;
    try {
        const img = await createImageBitmap(b);
        const skala = Math.min(1, 1600 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * skala));
        c.height = Math.max(1, Math.round(img.height * skala));
        const g = c.getContext("2d");
        if (!g) return b;
        g.fillStyle = "#fff";
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        return await new Promise<Blob>((ok) => c.toBlob((x) => ok(x ?? b), "image/jpeg", 0.85));
    } catch { return b; }
}

function FotoSlot({ label, blob, onAmbil, kunci, isian, galat }: { label: string; blob: Blob | null; onAmbil: (b: Blob) => void; kunci?: string; isian: KunciLayar; galat?: string }) {
    const [buka, setBuka] = useState(false);
    const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
    const nama = label.charAt(0).toLowerCase() + label.slice(1); // "foto toko", "foto KTP"
    const galatId = useId();
    useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
    return (
        <div className="grid gap-2">
            <span className="fi-label">{label}<span className="fi-req" aria-hidden>*</span></span>
            {url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt={`Pratinjau ${nama}`} style={{ width: "100%", maxHeight: "10rem", objectFit: "cover", borderRadius: "var(--r-md)" }} />
            )}
            <div className="fi-btnrow">
                <Button icon={<Camera className="fi-icon" aria-hidden />} disabled={Boolean(kunci)} disabledReason={kunci} onClick={() => setBuka(true)} data-isian={isian}
                    aria-describedby={galat ? galatId : undefined} aria-invalid={galat ? true : undefined}>
                    {blob ? `Ambil ulang ${nama}` : `Ambil ${nama}`}
                </Button>
            </div>
            {galat && <p className="fi-msg" id={galatId}>{galat}</p>}
            <CameraCapture open={buka} judul={label} onClose={() => setBuka(false)} onCapture={async (b) => { onAmbil(await kecilkan(b)); }} />
        </div>
    );
}

/** Toko yang tampak sama, juga dipakai rincian SPV dan Admin. `aksi` = tombol di tiap toko. */
export function DaftarSama({ sama, aksi }: { sama: Sama; aksi?: (t: TokoSama) => ReactNode }) {
    const baris = { display: "grid", gap: 4, padding: "10px 0", borderTop: "1px solid var(--line)", overflowWrap: "anywhere" } as const;
    return (
        <ul aria-label="Toko yang tampak sama" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {sama.toko.map((t) => (
                <li key={t.kode} style={baris}>
                    <b>{t.nama}</b>
                    <span className="fi-small"><span className="fi-mono">{t.kode}</span>{t.alamat ? ` · ${t.alamat}` : ""}</span>
                    <span className="fi-small fi-muted">{[t.sebab.join(", "), t.divisi.length ? `terdaftar di ${t.divisi.join(", ")}` : null].filter(Boolean).join(" · ")}</span>
                    {aksi?.(t)}
                </li>
            ))}
            {sama.ajuan.map((a) => (
                <li key={a.kode} style={baris}>
                    <b>{a.namaToko}</b>
                    <span className="fi-small"><span className="fi-mono">{a.kode}</span> · {a.milikSendiri ? "sudah Anda ajukan" : `sudah diajukan Sales ${a.divisi ?? "divisi lain"}`} pada {tanggalPendek(a.tanggal)}</span>
                    <span className="fi-small fi-muted">{LABEL_STATUS_NOO[a.status]}. Tunggu sampai selesai didaftarkan, lalu kunjungi dengan kode tokonya.</span>
                </li>
            ))}
        </ul>
    );
}

type Props = { salesCode: string; principle: string; tanggal: string; onDiajukan: () => void; kunci?: string };

export function TambahNoo({ salesCode, principle, tanggal, onDiajukan, kunci }: Props) {
    const [buka, setBuka] = useState(false);
    const [isi, setIsi] = useState<Teks>(KOSONG);
    const [fotoToko, setFotoToko] = useState<Blob | null>(null);
    const [fotoKtp, setFotoKtp] = useState<Blob | null>(null);
    const [lokasi, setLokasi] = useState<GeoCoords | null>(null);
    const [galatLokasi, setGalatLokasi] = useState<GalatLokasi | null>(null);
    const [mencariLokasi, setMencariLokasi] = useState(false);
    const [id, setId] = useState(() => crypto.randomUUID());
    const [sibuk, setSibuk] = useState(false);
    const [galat, setGalat] = useState("");
    // Hasil "Periksa toko" untuk isian toko yang persis sama; isian toko berubah = harus diperiksa lagi.
    const [diperiksa, setDiperiksa] = useState<{ isian: string; sama: Sama } | null>(null);
    const [beda, setBeda] = useState(false);
    const [alasanBeda, setAlasanBeda] = useState("");
    const [pembanding, setPembanding] = useState<Pembanding | null>(null);
    const [pemilikSama, setPemilikSama] = useState(false);
    const [alasanDuplikat, setAlasanDuplikat] = useState("");
    const [sukses, setSukses] = useState("");
    // Batal pada formulir terisi minta konfirmasi lewat dialog yang sama dengan penjaga pindah halaman.
    const [buangMinta, setBuangMinta] = useState(false);
    const [disentuh, setDisentuh] = useState<ReadonlySet<KunciLayar>>(new Set());
    const formRef = useRef<HTMLFormElement>(null);
    const idForm = useId();
    const kotor = buka && (Object.values(isi).some(Boolean) || Boolean(fotoToko || fotoKtp || lokasi));
    const jaga = useJagaPindah(kotor);
    useUnsavedGuard(kotor && !jaga.meninggalkan);
    const sentuh = (...k: KunciLayar[]) => setDisentuh((p) => (k.every((x) => p.has(x)) ? p : new Set([...p, ...k])));

    const ubah = (k: keyof Teks) => (e: { target: { value: string } }) => {
        setIsi((p) => ({ ...p, [k]: e.target.value }));
        setGalat("");
        // NIK/HP diubah = pembanding duplikat lama tidak berlaku lagi (server memeriksa ulang saat dikirim).
        if (k === "nik" || k === "noHp") { setPembanding(null); setPemilikSama(false); }
    };
    const cek = galatIsianNoo((k) => ({ ...isi, lat: lokasi ? String(lokasi.lat) : "", lng: lokasi ? String(lokasi.lng) : "",
        akurasi: lokasi ? String(Math.max(0, lokasi.accuracy)) : "" } as Record<string, string>)[k]);
    const galatLayar: Partial<Record<KunciLayar, string>> = {
        ...Object.fromEntries(Object.entries(cek.galat).map(([k, g]) => [k, g!.error])),
        ...(!fotoToko ? { fotoToko: "Ambil foto toko dulu." } : {}),
        ...(!fotoKtp ? { fotoKtp: "Ambil foto KTP dulu." } : {}),
    };
    const isianToko = JSON.stringify([isi.namaToko, isi.alamat, isi.kota, isi.noHp, lokasi?.lat, lokasi?.lng]);
    const sama = diperiksa?.isian === isianToko ? diperiksa.sama : null, mirip = sama ? [...sama.toko, ...sama.ajuan].map((x) => x.kode) : [];
    const bagianPemilik = sama !== null && (mirip.length === 0 || beda);
    const pertama = LAYAR_TOKO.find((k) => galatLayar[k]) ?? (bagianPemilik ? LAYAR_PEMILIK.find((k) => galatLayar[k]) : undefined);
    // Galat di bawah isian hanya sesudah isian itu disentuh (keluar dari isian / ambil foto / ambil lokasi) atau "Ke isian" diketuk.
    const galatDi = (k: KunciLayar) => (disentuh.has(k) ? galatLayar[k] : undefined);
    const alasan = kunci ?? (sama && mirip.length > 0 && !beda ? "Pilih tokonya, atau centang bahwa ini toko yang berbeda."
        : beda && mirip.length > 0 && alasanBeda.trim().length < 10 ? "Tulis kenapa ini toko yang berbeda (minimal 10 huruf)."
            : pertama ? galatLayar[pertama]
                : pembanding && !pemilikSama ? "KTP atau nomor HP ini sudah dipakai toko lain. Perbaiki isian, atau nyatakan pemiliknya sama."
                    : pemilikSama && alasanDuplikat.trim().length < 10 ? "Tulis penjelasan pemilik sama (minimal 10 huruf)." : undefined);
    /** Tampilkan SEMUA galat isian lalu fokus ke isian salah paling atas. */
    function keIsian() {
        sentuh(...LAYAR_TOKO, ...(bagianPemilik ? LAYAR_PEMILIK : []));
        // Sesudah render galat (dan sesudah peramban sentuh memindah fokus ke tombol yang diketuk) — fokus pindah ke isian salah paling atas.
        const el = pertama ? formRef.current?.querySelector<HTMLElement>(`[data-isian="${pertama}"]`) : null;
        if (el) setTimeout(() => el.focus(), 0);
    }

    async function ambilGps() {
        setMencariLokasi(true);
        setGalatLokasi(null);
        const r = await ambilLokasi();
        setMencariLokasi(false);
        sentuh("gps");
        if ("galat" in r) { setLokasi(null); setGalatLokasi(r.galat); } else setLokasi(r.coords);
    }

    function tutup(reset: boolean) {
        setBuka(false);
        if (!reset) return;
        setIsi(KOSONG); setFotoToko(null); setFotoKtp(null); setLokasi(null); setGalatLokasi(null); setGalat("");
        setPembanding(null); setPemilikSama(false); setAlasanDuplikat(""); setDiperiksa(null); setBeda(false); setAlasanBeda(""); setDisentuh(new Set()); setId(crypto.randomUUID());
    }

    async function periksa() {
        if (!lokasi) return;
        setSibuk(true); setGalat("");
        try {
            const d = await kirimFk("/api/form-kontrol/noo/periksa", { salesCode, namaToko: isi.namaToko, alamat: isi.alamat, kota: isi.kota, noHp: isi.noHp, lat: lokasi.lat, lng: lokasi.lng, akurasi: Math.max(0, lokasi.accuracy) });
            setDiperiksa({ isian: isianToko, sama: bacaSama(d) }); setBeda(false);
        } catch (e) { setGalat(e instanceof Error ? e.message : "Toko belum bisa diperiksa."); } finally { setSibuk(false); }
    }

    /** Toko yang dicari ternyata sudah ada: langsung masuk kunjungan hari ini, tanpa pengajuan. */
    async function pakaiToko(t: TokoSama) {
        setSibuk(true); setGalat("");
        try {
            await kirimFk("/api/form-kontrol/luar-rute", { salesCode, principle, date: tanggal, customerNo: t.disini?.customerNo ?? t.kode, divisiLain: !t.disini, alasan: "TOKO_POTENSI" }, { ulangAman: true });
            setSukses(`${t.nama} (${t.kode}) masuk kunjungan hari ini.${t.disini ? "" : " Bila hasilnya Order, toko langsung didaftarkan ke divisi Anda."}`);
            tutup(true); onDiajukan();
        } catch (e) { setGalat(e instanceof Error ? e.message : "Toko belum masuk kunjungan."); } finally { setSibuk(false); }
    }

    async function kirim() {
        if (pertama && !kunci && !(sama && !bagianPemilik)) { keIsian(); return; }
        if (alasan || sibuk) return;
        if (!sama) { await periksa(); return; }
        if (!fotoToko || !fotoKtp || !lokasi) return;
        setSibuk(true);
        setGalat("");
        const f = new FormData();
        f.set("id", id); f.set("salesCode", salesCode); f.set("principle", principle);
        for (const [k, v] of Object.entries(isi)) f.set(k, v);
        f.set("lat", String(lokasi.lat)); f.set("lng", String(lokasi.lng)); f.set("akurasi", String(Math.max(0, lokasi.accuracy)));
        f.set("fotoToko", new File([fotoToko], "toko.jpg", { type: fotoToko.type || "image/jpeg" }));
        f.set("fotoKtp", new File([fotoKtp], "ktp.jpg", { type: fotoKtp.type || "image/jpeg" }));
        if (pemilikSama) { f.set("pemilikSama", "ya"); f.set("alasanDuplikat", alasanDuplikat); }
        if (mirip.length) { f.set("beda", mirip.join(",")); f.set("alasanBeda", alasanBeda); }
        try {
            const j = await ambilJson("/api/form-kontrol/noo", { method: "POST", body: f });
            const d = j.data;
            if (j.status >= 200 && j.status < 300 && d?.row) {
                const row = d.row as { kode: string; namaToko: string };
                setSukses(`${row.namaToko} diajukan sebagai toko baru ${row.kode} dan masuk kunjungan hari ini (bertanda NOO). Berikutnya diperiksa SPV, Tax, lalu Admin. Order bisa dibuat sesudah toko terdaftar di Accurate.`);
                tutup(true);
                onDiajukan();
                return;
            }
            if (j.status === 0 || j.status >= 502 || !d) {
                setGalat(`${j.status === 0 ? PESAN_SINYAL : "Jawaban server tidak jelas."} Pengajuan belum tentu tersimpan. Kirim lagi; pengajuan yang sama tidak tercatat dua kali.`);
                return;
            }
            if (d.kode === "NOO_DUPLIKAT") setPembanding({ milik: larik(d.pembanding), pelanggan: larik(d.pelanggan), lain: larik(d.lain) });
            if (d.kode === "TOKO_SAMA" && d.sama) { setDiperiksa({ isian: isianToko, sama: bacaSama(d.sama as Record<string, unknown>) }); setBeda(false); }
            setGalat(typeof d.kode === "string" && typeof d.error === "string" ? d.error : sebabGagal(j.status));
        } finally { setSibuk(false); }
    }

    return (
        <Section title="Toko baru (NOO)" subtitle="belum ada di Accurate">
            <div className="fi-sect-in">
                <p className="fi-small fi-muted">
                    Untuk toko yang belum jadi pelanggan. Toko masuk kunjungan hari ini dengan tanda NOO, lalu diperiksa SPV, Tax, dan Admin. Order bisa dibuat sesudah toko terdaftar.
                </p>
                {sukses && <MessageStrip tone="pos" onClose={() => setSukses("")}>{sukses}</MessageStrip>}
                {!buka ? (
                    <div className="fi-btnrow">
                        <Button icon={<Store className="fi-icon" aria-hidden />} disabled={Boolean(kunci)} disabledReason={kunci}
                            onClick={() => { setBuka(true); setSukses(""); }}>Tambah toko baru</Button>
                        {kunci && <span className="fi-small fi-why">{kunci}</span>}
                    </div>
                ) : (
                    <form ref={formRef} className="grid gap-3" aria-label="Formulir toko baru" noValidate onSubmit={(e) => { e.preventDefault(); void kirim(); }}>
                        <h3 className="fi-title-3">Toko</h3>
                        <FormField label="Nama toko" required error={galatDi("namaToko")}>{(a) => <input {...a} data-isian="namaToko" className="fi-input" value={isi.namaToko} maxLength={120} autoComplete="off" onChange={ubah("namaToko")} onBlur={() => sentuh("namaToko")} />}</FormField>
                        <FormField label="Alamat toko" required error={galatDi("alamat")}>{(a) => <textarea {...a} data-isian="alamat" className="fi-input" rows={2} value={isi.alamat} maxLength={300} onChange={ubah("alamat")} onBlur={() => sentuh("alamat")} />}</FormField>
                        <FormField label="Kota atau kabupaten" required error={galatDi("kota")}>
                            {(a) => <select {...a} data-isian="kota" className="fi-input" value={isi.kota} onChange={ubah("kota")} onBlur={() => sentuh("kota")}>
                                <option value="">Pilih kota atau kabupaten</option>
                                {KOTA.map((k) => <option key={k}>{k}</option>)}
                            </select>}
                        </FormField>
                        <FormField label="No. HP pemilik" required help="Nomor seluler, mis. 0812… atau +62812…" error={galatDi("noHp")}>
                            {(a) => <input {...a} data-isian="noHp" className="fi-input fi-mono" type="tel" inputMode="tel" autoComplete="off" value={isi.noHp} maxLength={20} onChange={ubah("noHp")} onBlur={() => sentuh("noHp")} />}
                        </FormField>
                        <div className="grid gap-2">
                            <span className="fi-label">Lokasi GPS toko<span className="fi-req" aria-hidden>*</span></span>
                            {lokasi && (
                                <p className="fi-small fi-tnum" role="status">
                                    {lokasi.lat.toFixed(6)}, {lokasi.lng.toFixed(6)} · akurasi ± {Math.round(lokasi.accuracy)} m
                                    {lokasi.accuracy > 1000 && ". Akurasi rendah, tetap tercatat dan ditandai untuk SPV."}
                                </p>
                            )}
                            {galatLokasi && <MessageStrip tone="neg" title="Lokasi wajib.">{PESAN_LOKASI[galatLokasi]}</MessageStrip>}
                            {!galatLokasi && galatDi("gps") && <p className="fi-msg" id={`${idForm}-gps`}>{galatDi("gps")}</p>}
                            <div className="fi-btnrow">
                                <Button icon={<LocateFixed className="fi-icon" aria-hidden />} busy={mencariLokasi} disabled={sibuk} onClick={() => void ambilGps()} data-isian="gps"
                                    aria-describedby={!galatLokasi && galatDi("gps") ? `${idForm}-gps` : undefined} aria-invalid={galatDi("gps") ? true : undefined}>
                                    {lokasi ? "Ambil lokasi lagi" : "Ambil lokasi"}
                                </Button>
                            </div>
                        </div>
                        <FotoSlot label="Foto toko" isian="fotoToko" galat={galatDi("fotoToko")} blob={fotoToko} onAmbil={(b) => { setFotoToko(b); setGalat(""); sentuh("fotoToko"); }} kunci={sibuk ? "Sedang mengirim" : undefined} />
                        <div role="status">
                            {sama && mirip.length === 0 && <MessageStrip tone="pos">Tidak ada toko yang sama. Lanjutkan dengan data pemilik dan KTP.</MessageStrip>}
                            {sama && mirip.length > 0 && (
                                <MessageStrip tone="warn" title="Mungkin tokonya sudah ada.">
                                    <DaftarSama sama={sama} aksi={(t) => t.disini && !t.disini.aktif
                                        ? <span className="fi-small">Di divisi Anda toko ini sedang tidak aktif di Accurate. Minta Admin mengaktifkannya.</span>
                                        : <div><Button disabled={sibuk || Boolean(kunci)} disabledReason={kunci} aria-label={`Ini tokonya: ${t.nama}`} onClick={() => void pakaiToko(t)}>Ini tokonya, kunjungi</Button></div>} />
                                </MessageStrip>
                            )}
                        </div>
                        {sama && mirip.length > 0 && (
                            <label className="flex items-start gap-2" style={{ minHeight: 44 }}>
                                <input type="checkbox" checked={beda} onChange={(e) => { setBeda(e.target.checked); setGalat(""); }} style={{ width: 22, height: 22, marginTop: 2 }} />
                                <span>Ini toko yang berbeda dari semua toko di atas</span>
                            </label>
                        )}
                        {beda && mirip.length > 0 && (
                            <FormField label="Kenapa berbeda" required help="Dibaca SPV dan Admin. Minimal 10 huruf, mis. pemiliknya beda dan letaknya di seberang jalan.">
                                {(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={alasanBeda} onChange={(e) => setAlasanBeda(e.target.value)} />}
                            </FormField>
                        )}
                        {bagianPemilik && (
                            <fieldset className="grid gap-3" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
                                <legend className="fi-title-3" style={{ padding: 0, marginBottom: 12 }}>Pemilik dan KTP</legend>
                                <p className="fi-small fi-muted">KTP adalah data pribadi. Hanya SPV/SM tim, Tax, dan Admin yang bisa membukanya, dan siapa yang membuka tercatat.</p>
                                <FormField label="Nama pemilik" required error={galatDi("namaPemilik")}>{(a) => <input {...a} data-isian="namaPemilik" className="fi-input" value={isi.namaPemilik} maxLength={120} autoComplete="off" onChange={ubah("namaPemilik")} onBlur={() => sentuh("namaPemilik")} />}</FormField>
                                <FormField label="NIK (16 angka)" required error={galatDi("nik")}>
                                    {(a) => <input {...a} data-isian="nik" className="fi-input fi-mono" inputMode="numeric" autoComplete="off" value={isi.nik} maxLength={19} onChange={ubah("nik")} onBlur={() => sentuh("nik")} />}
                                </FormField>
                                <FormField label="Nama sesuai KTP" required error={galatDi("namaKtp")}>{(a) => <input {...a} data-isian="namaKtp" className="fi-input" value={isi.namaKtp} maxLength={120} autoComplete="off" onChange={ubah("namaKtp")} onBlur={() => sentuh("namaKtp")} />}</FormField>
                                <FormField label="Alamat sesuai KTP" required error={galatDi("alamatKtp")}>{(a) => <textarea {...a} data-isian="alamatKtp" className="fi-input" rows={2} value={isi.alamatKtp} maxLength={300} autoComplete="off" onChange={ubah("alamatKtp")} onBlur={() => sentuh("alamatKtp")} />}</FormField>
                                <FotoSlot label="Foto KTP" isian="fotoKtp" galat={galatDi("fotoKtp")} blob={fotoKtp} onAmbil={(b) => { setFotoKtp(b); setGalat(""); sentuh("fotoKtp"); }} kunci={sibuk ? "Sedang mengirim" : undefined} />
                            </fieldset>
                        )}
                        {bagianPemilik && pembanding && (
                            <MessageStrip tone="warn" title="KTP atau nomor HP ini sudah dipakai toko lain.">
                                <ul className="fi-titik">
                                    {pembanding.pelanggan.map((p) => <li key={p.kode}>{p.nama} (<span className="fi-mono">{p.kode}</span>), KTP sama</li>)}
                                    {pembanding.milik.map((p) => <li key={p.kode}>{p.namaToko} (<span className="fi-mono">{p.kode}</span>), {p.cocok.join(" dan ")} sama</li>)}
                                    {pembanding.lain.length > 0 && <li>{pembanding.lain.length} pengajuan Sales lain, {[...new Set(pembanding.lain.flatMap((x) => x.cocok))].join(" dan ")} sama</li>}
                                </ul>
                                Perbaiki isian bila salah ketik. Bila pemiliknya memang orang yang sama, nyatakan di bawah.
                            </MessageStrip>
                        )}
                        {bagianPemilik && pembanding && (
                            <label className="flex items-start gap-2" style={{ minHeight: 44 }}>
                                <input type="checkbox" checked={pemilikSama} onChange={(e) => setPemilikSama(e.target.checked)} style={{ width: 22, height: 22, marginTop: 2 }} />
                                <span>Saya menyatakan pemilik toko-toko ini memang orang yang sama</span>
                            </label>
                        )}
                        {bagianPemilik && pemilikSama && (
                            <FormField label="Penjelasan pemilik sama" required help="Dibaca SPV dan Tax. Minimal 10 huruf, mis. pemilik membuka toko kedua.">
                                {(a) => <textarea {...a} className="fi-input" rows={2} maxLength={500} value={alasanDuplikat} onChange={(e) => setAlasanDuplikat(e.target.value)} />}
                            </FormField>
                        )}
                        {galat && <MessageStrip tone="neg" title={sama ? "Belum diajukan." : "Belum diperiksa."}>{galat}</MessageStrip>}
                        <div className="fi-btnrow">
                            <Button type="submit" variant="primary" busy={sibuk} disabled={Boolean(alasan)} disabledReason={alasan}>{sama ? "Ajukan toko baru" : "Periksa toko"}</Button>
                            <Button variant="tertiary" disabled={sibuk} onClick={() => (kotor ? setBuangMinta(true) : tutup(true))}>Batal</Button>
                        </div>
                        {/* Wilayah live SELALU terpasang (pembaca layar mengumumkan perubahan galat pertama, bukan hanya saat fokus). */}
                        <div aria-live="polite" data-uji="galat-live">
                            {alasan && !kunci && (
                                <p className="fi-small fi-why">
                                    {alasan}{" "}
                                    {/* mousedown tidak memindah fokus: blur isian yang sedang diisi akan memunculkan galatnya dan menggeser tombol ini sebelum klik selesai. */}
                                    {pertama && alasan === galatLayar[pertama] && <button type="button" className="fi-btn fi-btn--tertiary" onMouseDown={(e) => e.preventDefault()} onClick={keIsian}>Ke isian yang belum benar</button>}
                                </p>
                            )}
                        </div>
                    </form>
                )}
                <ConfirmDialog open={jaga.tujuan !== null || buangMinta} onClose={buangMinta ? () => setBuangMinta(false) : jaga.tetap} title="Buang isian toko baru?" tone="negative"
                    description={`Isian, foto toko, foto KTP, dan lokasi belum diajukan. ${buangMinta ? "Bila dibuang" : "Bila pindah halaman"}, semuanya hilang dan harus diambil ulang.`}
                    confirmLabel={buangMinta ? "Buang isian" : "Buang isian dan pindah"} cancelLabel="Tetap di sini"
                    onConfirm={buangMinta ? () => { setBuangMinta(false); tutup(true); } : jaga.pindah} />
            </div>
        </Section>
    );
}
