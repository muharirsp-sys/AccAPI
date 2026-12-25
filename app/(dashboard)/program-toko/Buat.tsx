/*
 * Tujuan: Membuat program toko: jenis, surat, masa, yang harus dilakukan toko, bukti atau target, barang, dan toko pesertanya. Isian awal bisa diambil dari surat di Aturan Promo.
 * Caller: ./Program (`?baru=1`). Dependensi: GET /api/program-toko?pilihan|surat, POST { baru }, ./bersama, lib/program-toko/aturan. Main Functions: Buat (default). Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, ErrorState, MessageStrip, Section, Skeleton } from "@/components/fiori/core";
import { FormField, useLoad, useUnsavedGuard } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { JENIS_PROGRAM, JENIS_PROGRAM_SAH, SATUAN, TEKS_MAKS, bacaKode, uraiProgram, type JenisProgram } from "@/lib/program-toko/aturan";
import type { SuratPromo } from "@/lib/program-toko/db";
import { URL_PROGRAM, teksMasa } from "./bersama";

const KOSONG = { jenis: "" as JenisProgram | "", principal: "", surat: "", nama: "", dari: "", sampai: "", kewajiban: "", manfaat: "", buktiMinta: "", tiapBulan: false, target: "", satuan: "RP", barang: "", toko: "" };
type Isian = typeof KOSONG;
const kunci = (s: SuratPromo) => `${s.principal}|${s.surat}`;

export default function Buat({ onSelesai }: { onSelesai: (id: string, nomor: string, toko: number) => void }) {
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_PROGRAM}?pilihan=1`, (j) => j as unknown as { principal: string[]; surat: SuratPromo[] }, "Pilihan principal gagal dimuat."), []));
    const [x, setX] = useState<Isian>(KOSONG), [id] = useState(() => crypto.randomUUID()), [dari, setDari] = useState(""), [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState(""), [kabar, setKabar] = useState("");
    const set = (p: Partial<Isian>) => { setGalat(""); setX((v) => ({ ...v, ...p })); }, d = load.data;
    useUnsavedGuard(x.nama.trim() !== "" || x.toko.trim() !== "");
    if (!d) return load.status === "galat" ? <ErrorState title="Formulir belum bisa dibuka" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat formulir" />;
    async function ambil(k: string) {
        setDari(k); setKabar(""); setGalat("");
        const s = d!.surat.find((v) => kunci(v) === k);
        if (!s) return;
        const r = await baca(`${URL_PROGRAM}?${new URLSearchParams({ surat: s.surat, principal: s.principal })}`, (j) => j as unknown as SuratPromo & { barang: string[]; toko: string[]; poPertama: boolean }, "Isi surat gagal dibaca.");
        if (!r.data) return setGalat(r.error ?? "Isi surat gagal dibaca.");
        const { barang, toko, poPertama } = r.data;
        setX((v) => ({ ...v, principal: s.principal, surat: s.surat, nama: s.label || v.nama, dari: s.dari, sampai: s.sampai, barang: barang.join("\n"), toko: toko.join("\n"), jenis: v.jenis || (poPertama ? "listing" : "") }));
        setKabar(`Terisi dari ${s.surat}: ${barang.length} barang dan ${toko.length} toko.${toko.length ? "" : " Surat ini tidak punya daftar toko peserta, jadi isi sendiri."} Periksa lagi sebelum menyimpan.`);
    }
    async function simpan() {
        const cek = uraiProgram({ ...x, id });
        if ("error" in cek) return setGalat(cek.error);
        setSibuk(true); setGalat("");
        try { const h = await kirim(URL_PROGRAM, { baru: cek.isi }); onSelesai(id, String(h.nomor), Number(h.toko)); }
        catch (e) { setGalat(e instanceof Error ? e.message : "Program belum tersimpan."); setSibuk(false); }
    }
    const beli = x.jenis === "pembelian", jumlahToko = bacaKode(x.toko).length, jumlahBarang = bacaKode(x.barang).length;
    const teks = (k: "surat" | "nama" | "buktiMinta", label: string, o: { wajib?: boolean; bantuan?: string; maks: number }) => <FormField label={label} required={o.wajib} help={o.bantuan}>{(a) => <input {...a} className="fi-input" maxLength={o.maks} value={x[k]} onChange={(e) => set({ [k]: e.target.value })} />}</FormField>;
    const panjang = (k: "kewajiban" | "manfaat" | "barang" | "toko", label: string, o: { wajib?: boolean; bantuan?: string; baris?: number; maks?: number }) => <FormField label={label} required={o.wajib} help={o.bantuan}>{(a) => <textarea {...a} className="fi-input" rows={o.baris ?? 3} maxLength={o.maks ?? TEKS_MAKS} value={x[k]} onChange={(e) => set({ [k]: e.target.value })} />}</FormField>;
    const tanggal = (k: "dari" | "sampai", label: string) => <FormField label={label} required>{(a) => <input {...a} type="date" className="fi-input" value={x[k]} onChange={(e) => set({ [k]: e.target.value })} />}</FormField>;
    return (
        <Section title="Buat program">
            <div className="fi-sect-in grid gap-3">
                {d.surat.length > 0 && <FormField label="Ambil isi dari surat" help="Boleh dilewati. Yang tampil hanya surat yang masih berlaku di Aturan Promo.">{(a) => <select {...a} className="fi-input" value={dari} onChange={(e) => void ambil(e.target.value)}><option value="">Isi sendiri</option>{d.surat.map((s) => <option key={kunci(s)} value={kunci(s)}>{s.principal}: {s.surat}{s.label ? `, ${s.label}` : ""}, {teksMasa(s)}</option>)}</select>}</FormField>}
                {kabar && <MessageStrip tone="info" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
                <FormField label="Jenis program" required>{(a) => <select {...a} className="fi-input" value={x.jenis} onChange={(e) => set({ jenis: e.target.value as Isian["jenis"] })}><option value="">Pilih jenis</option>{JENIS_PROGRAM_SAH.map((j) => <option key={j} value={j}>{JENIS_PROGRAM[j].label}</option>)}</select>}</FormField>
                <FormField label="Principal" required>{(a) => <select {...a} className="fi-input" value={x.principal} onChange={(e) => set({ principal: e.target.value })}><option value="">Pilih principal</option>{d.principal.map((v) => <option key={v} value={v}>{v}</option>)}</select>}</FormField>
                {teks("surat", "Nomor surat", { wajib: true, bantuan: "Bila tidak bersurat, tulis dasar programnya.", maks: 80 })}
                {teks("nama", "Nama program", { wajib: true, maks: 200 })}
                <div className="grid gap-3 sm:grid-cols-2">{tanggal("dari", "Mulai")}{tanggal("sampai", "Berakhir")}</div>
                {panjang("kewajiban", "Yang harus dilakukan toko", { wajib: true, bantuan: "Kalimat ini dibaca Sales di toko. Contoh: pasang dua baris di rak depan selama program." })}
                {panjang("manfaat", "Yang diterima toko", { bantuan: "Boleh kosong.", baris: 2 })}
                {beli ? <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label="Target tiap toko" required help="Dihitung sendiri dari faktur selama program.">{(a) => <input {...a} type="number" inputMode="decimal" min={0} step="any" className="fi-input" value={x.target} onChange={(e) => set({ target: e.target.value })} />}</FormField>
                    <FormField label="Satuan target" required>{(a) => <select {...a} className="fi-input" value={x.satuan} onChange={(e) => set({ satuan: e.target.value })}>{Object.entries(SATUAN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</FormField>
                </div> : x.jenis && <>
                    {teks("buktiMinta", "Bukti yang diminta", { bantuan: `Bila kosong: ${JENIS_PROGRAM[x.jenis].bukti}.`, maks: 200 })}
                    <label className="fi-check"><input type="checkbox" checked={x.tiapBulan} onChange={(e) => set({ tiapBulan: e.target.checked })} /> Bukti diminta tiap bulan</label>
                </>}
                {(beli || x.jenis === "listing") && panjang("barang", `Kode barang${jumlahBarang ? ` (${jumlahBarang})` : ""}`, { wajib: !beli, bantuan: beli ? "Kosongkan bila semua barang principal ini dihitung. Satu kode per baris, atau tempel dari Excel." : "Barang yang harus masuk ke toko. Satu kode per baris, atau tempel dari Excel.", maks: 40_000 })}
                {panjang("toko", `Kode toko peserta${jumlahToko ? ` (${jumlahToko})` : ""}`, { wajib: true, bantuan: "Satu kode per baris, atau tempel dari Excel.", baris: 5, maks: 80_000 })}
                {galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={sibuk} onClick={() => void simpan()}>Simpan program</Button></div>
            </div>
        </Section>
    );
}
