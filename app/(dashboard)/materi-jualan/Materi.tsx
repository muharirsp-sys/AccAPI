/*
 * Tujuan: Materi jualan (owner Q61): daftar, menulis, memperbaiki lewat materi pengganti, mengesahkan, menolak, dan mencabut. Isinya tampil apa adanya di layar kunjungan Sales.
 * Caller: ./page.tsx. Dependensi: GET|POST /api/materi-jualan, lib/keberatan/aturan, components/fiori. Main Functions: Materi (default), Rincian, Tulis.
 * Side Effects: HTTP. Tombol mengikuti izin dari server; server memeriksa ulang.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, EmptyState, ErrorState, FlexibleColumnLayout, KeyValues, ListItem, MessageStrip, Section, Skeleton, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad, useUnsavedGuard } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { ALASAN_MIN, ISI_MAKS, JUDUL_MAKS, KEBERATAN, KODE_KEBERATAN, STATUS_MATERI, SUMBER_MAKS, uraiMateri, type AksiMateri, type KodeKeberatan } from "@/lib/keberatan/aturan";
import type { BarisMateri } from "@/lib/keberatan/db";
import { hariIniWita, tanggalWita, waktuWita } from "@/lib/tampil";

const URL_MATERI = "/api/materi-jualan", UL = { listStyle: "none", padding: 0, margin: 0 } as const;
type Data = { rows: BarisMateri[]; principal: string[]; bisaTulis: boolean; bisaSahkan: boolean };
const Lencana = ({ m }: { m: BarisMateri }) => m.berakhir ? <StatusBadge tone="neu">Sudah berakhir</StatusBadge> : <StatusBadge tone={STATUS_MATERI[m.status].tone}>{STATUS_MATERI[m.status].label}</StatusBadge>;
const teksMasa = (m: BarisMateri) => `${tanggalWita(m.dari)} sampai ${m.sampai ? tanggalWita(m.sampai) : "dicabut"}`;

export default function Materi() {
    const [lama, setLama] = useState(false), [pilih, setPilih] = useState<string | null>(null), [tulis, setTulis] = useState<{ dari: BarisMateri | null } | null>(null), [kabar, setKabar] = useState("");
    const [load, ulang] = useLoad(useCallback(() => baca(`${URL_MATERI}${lama ? "?lama=1" : ""}`, (j) => j as unknown as Data, "Materi jualan gagal dimuat."), [lama])), d = load.data, m = d?.rows.find((x) => x.id === pilih);
    const selesai = (teks: string) => { setKabar(teks); setTulis(null); ulang(); };
    const kepala = (
        <header className="fi-page-head">
            <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Promo &amp; Klaim</span></li><li><span aria-current="page">Materi Jualan</span></li></ol></nav>
            <div className="fi-page-bar"><h1>Materi Jualan</h1>{(d?.bisaTulis || tulis) && <Button variant={tulis ? "secondary" : "primary"} onClick={() => setTulis(tulis ? null : { dari: null })}>{tulis ? "Kembali ke daftar" : "Tulis materi"}</Button>}</div>
            <p>Jawaban untuk keberatan toko. Sales membacanya di layar kunjungan sesudah disahkan. Promo tidak perlu ditulis di sini karena diambil dari Aturan Promo.</p>
            {!tulis && <FormField label="Tampilkan">{(a) => <select {...a} className="fi-input" value={lama ? "lama" : "kini"} onChange={(e) => { setLama(e.target.value === "lama"); setPilih(null); }}><option value="kini">Berlaku dan menunggu disahkan</option><option value="lama">Ditolak, dicabut, atau berakhir</option></select>}</FormField>}
        </header>
    );
    if (!d) return <div className="fi-page">{kepala}{load.status === "galat" ? <ErrorState title="Materi jualan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat materi" />}</div>;
    if (tulis) return <div className="fi-page">{kepala}<Tulis principal={d.principal} dari={tulis.dari} onSelesai={() => selesai("Materi tersimpan dan menunggu disahkan orang lain.")} /></div>;
    const daftar = (
        <Section title="Daftar materi" subtitle={`${d.rows.length} materi`}>
            {d.rows.length === 0 ? <EmptyState title={lama ? "Belum ada materi lama" : "Belum ada materi"} message={lama || !d.bisaTulis ? undefined : "Tekan Tulis materi. Ambil isinya dari brosur atau surat principal."} />
                : <ul aria-label="Daftar materi" style={UL}>{d.rows.map((x) => <li key={x.id}><ListItem current={x.id === pilih} onClick={() => setPilih(x.id)} title={x.judul} badge={<Lencana m={x} />} meta={`${x.principal}. ${x.keberatan.map((k) => KEBERATAN[k]?.label ?? k).join(", ")}`} /></li>)}</ul>}
        </Section>
    );
    return (
        <div className="fi-page">
            {kepala}{kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            {load.status === "galat" && <MessageStrip tone="neg" title="Gagal memuat ulang.">{load.error} Yang tampil adalah hasil sebelumnya.</MessageStrip>}
            <FlexibleColumnLayout list={daftar} detail={m ? <Rincian key={`${m.id}${m.status}`} m={m} d={d} onGanti={() => setTulis({ dari: m })} onSelesai={selesai} /> : <EmptyState title="Pilih materi di daftar" message="Isi dan sumbernya tampil di sini." />}
                detailOpen={m !== undefined} onBack={() => setPilih(null)} listLabel="Daftar materi" detailLabel="Isi materi" />
        </div>
    );
}

const DIALOG = { sahkan: ["Sahkan materi", "Sales principal ini langsung bisa membacanya"], tolak: ["Tolak materi", "Penulis harus membuat materi baru"], cabut: ["Cabut materi", "Sales tidak melihatnya lagi"] } as const satisfies Record<AksiMateri, readonly [string, string]>;
function Rincian({ m, d, onGanti, onSelesai }: { m: BarisMateri; d: Data; onGanti: () => void; onSelesai: (teks: string) => void }) {
    const [aksi, setAksi] = useState<AksiMateri | null>(null), [alasan, setAlasan] = useState(""), menunggu = m.status === "menunggu", berlaku = m.status === "berlaku" && !m.berakhir;
    const jalan = async () => { await kirim(URL_MATERI, { id: m.id, aksi, alasan: alasan.trim(), semula: m.status }); setAksi(null); onSelesai({ sahkan: `${m.judul}: disahkan.`, tolak: `${m.judul}: ditolak.`, cabut: `${m.judul}: dicabut.` }[aksi!]); };
    const cabut = (berlaku && d.bisaSahkan) || (menunggu && m.milikSaya);
    return (
        <Section title={m.judul} actions={<Lencana m={m} />}>
            <div className="fi-sect-in grid gap-3">
                <p style={{ margin: 0, whiteSpace: "pre-line", overflowWrap: "anywhere" }}>{m.isi}</p>
                <KeyValues items={[["Principal", m.principal], ["Untuk keberatan", m.keberatan.map((k) => KEBERATAN[k]?.label ?? k).join(", ")], ["Sumber", m.sumber], ["Berlaku", teksMasa(m)], ["Ditulis", `${m.dibuatNama}, ${waktuWita(m.dibuatPada)}`],
                    ...(m.menggantiJudul ? [["Mengganti", m.menggantiJudul] as [string, string]] : []), ...(m.diputusNama ? [[STATUS_MATERI[m.status].label, `${m.diputusNama}, ${waktuWita(m.diputusPada)}`] as [string, string]] : []), ...(m.alasan ? [["Alasan", m.alasan] as [string, string]] : [])]} />
                {menunggu && m.milikSaya && d.bisaSahkan && <MessageStrip tone="info">Anda yang menulis materi ini, jadi harus disahkan orang lain.</MessageStrip>}
                <div className="fi-btnrow">
                    {menunggu && d.bisaSahkan && !m.milikSaya && <><Button variant="primary" onClick={() => setAksi("sahkan")}>Sahkan</Button><Button onClick={() => setAksi("tolak")}>Tolak</Button></>}
                    {berlaku && d.bisaTulis && <Button onClick={onGanti}>Tulis pengganti</Button>}
                    {cabut && <Button onClick={() => setAksi("cabut")}>{menunggu ? "Batalkan" : "Cabut"}</Button>}
                </div>
            </div>
            {aksi && <ConfirmDialog open onClose={() => setAksi(null)} title={DIALOG[aksi][0]} confirmLabel={DIALOG[aksi][0]} tone={aksi === "sahkan" ? undefined : "negative"} onConfirm={jalan}
                confirmDisabled={aksi !== "sahkan" && alasan.trim().length < ALASAN_MIN ? `Tulis alasannya, minimal ${ALASAN_MIN} huruf` : undefined}
                facts={[["Materi", m.judul], ["Sumber", m.sumber], ["Akibat", aksi === "sahkan" && m.menggantiJudul ? `${DIALOG.sahkan[1]}, dan materi lama dicabut` : DIALOG[aksi][1]]]}>
                {aksi !== "sahkan" && <FormField label="Alasan" required>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={alasan} onChange={(e) => setAlasan(e.target.value)} />}</FormField>}
            </ConfirmDialog>}
        </Section>
    );
}

function Tulis({ principal, dari, onSelesai }: { principal: string[]; dari: BarisMateri | null; onSelesai: () => void }) {
    const [id] = useState(() => crypto.randomUUID()), [x, setX] = useState({ principal: dari?.principal ?? "", keberatan: (dari?.keberatan ?? []) as KodeKeberatan[], judul: dari?.judul ?? "", isi: dari?.isi ?? "", sumber: dari?.sumber ?? "", dari: hariIniWita(), sampai: dari?.sampai ?? "" });
    const [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState(""), set = (p: Partial<typeof x>) => { setGalat(""); setX((v) => ({ ...v, ...p })); };
    useUnsavedGuard(x.isi.trim() !== (dari?.isi ?? ""));
    async function simpan() {
        const u = uraiMateri({ ...x, id, mengganti: dari?.id ?? "" });
        if ("error" in u) return setGalat(u.error);
        setSibuk(true); setGalat("");
        try { await kirim(URL_MATERI, { baru: u.isi }); onSelesai(); } catch (e) { setGalat(e instanceof Error ? e.message : "Materi belum tersimpan."); setSibuk(false); }
    }
    const tanggal = (k: "dari" | "sampai", label: string, wajib: boolean, help?: string) => <FormField label={label} required={wajib} help={help}>{(a) => <input {...a} type="date" className="fi-input" value={x[k]} onChange={(e) => set({ [k]: e.target.value })} />}</FormField>;
    return (
        <Section title={dari ? `Pengganti: ${dari.judul}` : "Tulis materi"}>
            <div className="fi-sect-in grid gap-3">
                {dari && <MessageStrip tone="info">Materi lama tetap dibaca Sales sampai penggantinya disahkan.</MessageStrip>}
                <FormField label="Principal" required>{(a) => <select {...a} className="fi-input" disabled={dari !== null} value={x.principal} onChange={(e) => set({ principal: e.target.value })}><option value="">Pilih principal</option>{principal.map((v) => <option key={v} value={v}>{v}</option>)}</select>}</FormField>
                <fieldset className="grid gap-1" style={{ border: 0, margin: 0, padding: 0 }}><legend className="fi-label">Untuk keberatan</legend>
                    {KODE_KEBERATAN.map((k) => <label key={k} className="fi-check"><input type="checkbox" checked={x.keberatan.includes(k)} onChange={(e) => set({ keberatan: e.target.checked ? [...x.keberatan, k] : x.keberatan.filter((v) => v !== k) })} /> {KEBERATAN[k].label}</label>)}</fieldset>
                <FormField label="Judul" required>{(a) => <input {...a} className="fi-input" maxLength={JUDUL_MAKS} value={x.judul} onChange={(e) => set({ judul: e.target.value })} />}</FormField>
                <FormField label="Jawaban" required help="Tulis seperti Sales akan mengucapkannya di toko. Hanya yang tertulis di materi principal.">{(a) => <textarea {...a} className="fi-input" rows={6} maxLength={ISI_MAKS} value={x.isi} onChange={(e) => set({ isi: e.target.value })} />}</FormField>
                <FormField label="Sumber" required help="Nama brosur, nomor surat, atau tanggal presentasi principal.">{(a) => <input {...a} className="fi-input" maxLength={SUMBER_MAKS} value={x.sumber} onChange={(e) => set({ sumber: e.target.value })} />}</FormField>
                <div className="grid gap-3 sm:grid-cols-2">{tanggal("dari", "Mulai berlaku", true, dari ? "Pengganti baru bisa disahkan mulai tanggal ini." : undefined)}{tanggal("sampai", "Berakhir", false, "Boleh kosong bila tidak ada batasnya.")}</div>
                {galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}
                <div className="fi-btnrow"><Button variant="primary" busy={sibuk} onClick={() => void simpan()}>Simpan materi</Button></div>
            </div>
        </Section>
    );
}
