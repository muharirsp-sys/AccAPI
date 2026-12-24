/*
 * Tujuan: Akun SIAPI (siapi.id, portal ABC) yang dipakai robot laporan ABCPI — tampil tanpa password; isi/ganti lewat "Simpan & uji login".
 * Caller: app/(dashboard)/laporan-harian/LaporanHarian.tsx (bagian Laporan ABCPI, hanya laporan_harian.send).
 * Dependensi: GET/POST /api/laporan-harian/abcpi, components/fiori/{core,interactive}, form-kontrol/lapangan (ambilJson: putus tidak melempar).
 * Main Functions: AkunSiapi. Side Effects: POST {aksi:"akun"} = login uji ke SIAPI, lalu password disimpan terenkripsi di server.
 */
"use client";

import { useCallback, useState } from "react";
import { KeyRound } from "lucide-react";
import { Button, KeyValues, MessageStrip, Section } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { ambil } from "@/lib/rekapan-nota/ui";
import { sebabHttp, waktuWita } from "@/lib/tampil";
import { ambilJson } from "../form-kontrol/lapangan";

type Akun = { username: string; idsap: string; distnm: string; diperbarui: string; oleh: string } | null;
const API = "/api/laporan-harian/abcpi";

export default function AkunSiapi() {
    const [akun, muat] = useLoad(useCallback(() => ambil<Akun>(API, (j) => (j as { akunSiapi: Akun }).akunSiapi), []));
    const [ganti, setGanti] = useState(false);
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [sibuk, setSibuk] = useState(false);
    const [galat, setGalat] = useState<{ tone: "neg" | "warn"; judul: string; teks: string } | null>(null);
    const a = akun.data;
    const tampilForm = ganti || (akun.status !== "memuat" && !a); // muat gagal pun admin tetap bisa mengisi akun

    const simpan = async () => {
        setSibuk(true);
        setGalat(null);
        const { status, data } = await ambilJson(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ aksi: "akun", username, password }) });
        setSibuk(false);
        if (status === 0 || status >= 502 || !data) {
            setGalat({ tone: "warn", judul: "Hasilnya belum pasti.", teks: "Koneksi terputus sebelum SIAPI menjawab. Muat ulang halaman untuk melihat apakah akunnya sudah tersimpan." });
            return;
        }
        if (status < 200 || status >= 300) { setGalat({ tone: "neg", judul: "Login belum diterima SIAPI.", teks: `${data.galat ?? data.error ?? sebabHttp(status)} Akun tidak disimpan.` }); return; }
        setPassword("");
        setGanti(false);
        muat();
    };

    return (
        <Section id="akun-siapi" title="Akun SIAPI (ABC)" subtitle="dipakai robot ABCPI untuk masuk siapi.id, password disimpan terenkripsi"
            actions={a && !ganti ? <Button onClick={() => setGanti(true)}>Ganti akun</Button> : undefined}>
            <div className="fi-sect-in">
                {akun.status === "galat" && <MessageStrip tone="neg" title="Akun SIAPI tidak terbaca.">{akun.error}</MessageStrip>}
                {a && !ganti && <KeyValues align="start" items={[
                    ["Username", a.username],
                    ["Distributor", `${a.idsap} ${a.distnm}`],
                    ["Disimpan", `${waktuWita(a.diperbarui)}${a.oleh ? `, oleh ${a.oleh}` : ""}`],
                ]} />}
                {tampilForm && (
                    <form onSubmit={(e) => { e.preventDefault(); if (username.trim() && password) void simpan(); }} style={{ display: "grid", gap: "var(--stack)" }}>
                        <div className="fi-formgrid">
                            <FormField label="Username SIAPI" required>
                                {(x) => <input {...x} className="fi-input" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />}
                            </FormField>
                            <FormField label="Password SIAPI" required>
                                {(x) => <input {...x} className="fi-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
                            </FormField>
                        </div>
                        {galat && <MessageStrip tone={galat.tone} title={galat.judul} onClose={() => setGalat(null)}>{galat.teks}</MessageStrip>}
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                            <Button type="submit" variant="primary" icon={<KeyRound className="fi-icon" aria-hidden />} busy={sibuk}
                                disabled={!username.trim() || !password} disabledReason={sibuk ? "Sedang menguji login ke SIAPI" : !username.trim() || !password ? "Isi username dan password SIAPI dulu" : undefined}>
                                Simpan &amp; uji login
                            </Button>
                            {ganti && <Button variant="tertiary" onClick={() => setGanti(false)} disabled={sibuk}>Batal</Button>}
                        </div>
                    </form>
                )}
            </div>
        </Section>
    );
}
