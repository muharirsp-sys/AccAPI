/*
 * Tujuan: Mengecek satu outlet NKA dari ponsel (owner Q1154): ketersediaan, display, harga, dan promo untuk satu principal, dengan foto dan lokasi. Butirnya sama dengan cek outlet di layar kunjungan.
 * Caller: ./Nka. Dependensi: POST /api/nka dan /api/nka/foto, visit/[custCode]/CekOutlet (isian), components/form-kontrol/camera-capture, lib/form-kontrol/{location,saran-stok}, lib/image/compress. Main Functions: Cek, Foto.
 * Side Effects: kamera, lokasi ponsel, HTTP. Butuh sinyal; isian tetap di layar bila kirimnya gagal.
 */
"use client";

import { useRef, useState } from "react";
import { Camera, MapPin } from "lucide-react";
import { Button, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import CameraCapture from "@/components/form-kontrol/camera-capture";
import { CekOutletIsian } from "@/app/(dashboard)/form-kontrol/visit/[custCode]/CekOutlet";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { PESAN_GPS_KUNJUNGAN, ambilLokasi, type GeoCoords } from "@/lib/form-kontrol/location";
import { periksaCekOutlet, type CekOutlet } from "@/lib/form-kontrol/saran-stok";
import { kecilkanFoto } from "@/lib/image/compress";
import type { Titik } from "@/lib/nka/db";
import { URL_NKA, angka, pesan, useIsian } from "./bersama";

export function Cek({ titik, principal, onIsi, onSelesai }: { titik: Titik; principal: string[]; onIsi: (terisi: boolean) => void; onSelesai: (teks: string) => void }) {
    const [p, setP] = useState(principal.length === 1 ? principal[0] : ""), [isi, setIsi] = useState<CekOutlet[]>([]), [lokasi, setLokasi] = useState<GeoCoords | null>(null), [membaca, setMembaca] = useState(false), [sibuk, setSibuk] = useState(false), [salah, setSalah] = useState("");
    useIsian(isi.length > 0, onIsi);
    // Kirim ulang dengan isi yang sama memakai id yang sama; isi yang sudah diperbaiki menjadi hasil cek baru, supaya perbaikannya tidak hilang.
    const kiriman = useRef({ isi: "", id: "" });
    async function bacaLokasi() { setMembaca(true); setSalah(""); const h = await ambilLokasi(); if ("coords" in h) setLokasi(h.coords); else setSalah(PESAN_GPS_KUNJUNGAN[h.galat].replace("tekan Coba lagi", "tekan Baca lokasi")); setMembaca(false); }
    async function simpan() {
        const u = periksaCekOutlet(isi);
        if (!p) return setSalah("Pilih principalnya."); if ("error" in u) return setSalah(u.error); if (!lokasi) return setSalah("Baca lokasinya dulu.");
        const cek = { titikId: titik.id, principal: p, isi: u.baris, ...lokasi }, kunci = JSON.stringify(cek);
        if (kiriman.current.isi !== kunci) kiriman.current = { isi: kunci, id: crypto.randomUUID() };
        setSibuk(true); setSalah("");
        try { await kirim(URL_NKA, { cek: { id: kiriman.current.id, ...cek } }); onSelesai(`${titik.nama}: hasil cek ${p} tersimpan.`); } catch (e) { setSalah(pesan(e)); setSibuk(false); }
    }
    return (
        <Section title={`Cek ${titik.nama}`} subtitle={titik.alamat || undefined}>
            <div className="fi-sect-in grid gap-3">
                <FormField label="Principal" required help="Isi satu per satu bila mengecek beberapa principal.">{(a) => <select {...a} className="fi-input" value={p} onChange={(e) => { setP(e.target.value); setSalah(""); }}><option value="">Pilih principal</option>{principal.map((x) => <option key={x}>{x}</option>)}</select>}</FormField>
                <div className="flex flex-wrap items-center gap-2"><Button icon={<MapPin className="fi-icon" aria-hidden />} busy={membaca} onClick={() => void bacaLokasi()}>{lokasi ? "Baca lokasi lagi" : "Baca lokasi"}</Button>{lokasi ? <StatusBadge tone="pos">Lokasi terbaca, ketelitian {angka(Math.round(lokasi.accuracy))} meter</StatusBadge> : <span className="fi-small">Baca lokasi di outletnya, sebelum mengambil foto.</span>}</div>
                <CekOutletIsian isi={isi} ubah={(v) => { setIsi(v); setSalah(""); }} salesName="" custName={titik.nama} foto={(label, url, simpanUrl) => <Foto label={label} outlet={titik.nama} lokasi={lokasi} ada={url !== null} onSimpan={simpanUrl} />} />
                {salah && <MessageStrip tone="neg" title="Belum tersimpan.">{salah}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={sibuk} onClick={() => void simpan()}>Simpan hasil cek</Button></div>
            </div>
        </Section>
    );
}

/** Kegagalan unggah tampil di dialog kamera; fotonya tetap di sana dan bisa dikirim lagi. */
function Foto({ label, outlet, lokasi, ada, onSimpan }: { label: string; outlet: string; lokasi: GeoCoords | null; ada: boolean; onSimpan: (url: string) => void }) {
    const [buka, setBuka] = useState(false);
    async function unggah(blob: Blob) {
        const fd = new FormData(); fd.append("file", new File([await kecilkanFoto(blob)], "outlet.jpg", { type: "image/jpeg" })); fd.append("outlet", outlet); fd.append("lat", String(lokasi!.lat)); fd.append("lng", String(lokasi!.lng));
        const h = await fetch(`${URL_NKA}/foto`, { method: "POST", body: fd }).catch(() => null), j = await h?.json().catch(() => null) as { url?: string; error?: string } | null | undefined;
        if (!h?.ok || !j?.url) throw new Error(j?.error ?? "Foto belum terkirim. Periksa sinyal, lalu kirim lagi.");
        onSimpan(j.url);
    }
    return (
        <div className="flex flex-wrap items-center gap-2">
            <Button icon={<Camera className="fi-icon" aria-hidden />} disabled={!lokasi} disabledReason="Baca lokasinya dulu" onClick={() => setBuka(true)}>{ada ? "Ganti" : "Ambil"} foto {label}</Button>{ada && <StatusBadge tone="pos">Foto terkirim</StatusBadge>}
            <CameraCapture open={buka} onClose={() => setBuka(false)} onCapture={unggah} judul={`Foto ${label}`} />
        </div>
    );
}
