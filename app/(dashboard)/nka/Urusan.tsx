/*
 * Tujuan: Urusan di kantor pusat satu jaringan NKA (owner Q1154, Q1162): negosiasi, listing, kontrak, persetujuan; perkembangan, hasil beserta dokumennya, riwayat, dan pantauan barang listing.
 * Caller: ./Rincian. Dependensi: GET|POST /api/nka, lib/nka/aturan, components/fiori. Main Functions: DaftarUrusan, IsiUrusan, UbahUrusan. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, EmptyState, KeyValues, ListItem, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { kirim } from "@/app/(dashboard)/kasus/Kasus";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { ALASAN_MIN, HARI, JENIS_URUSAN, STATUS_URUSAN, periksaUrusan, urusanBerjalan, type AksiUrusan } from "@/lib/nka/aturan";
import type { Riwayat, Urusan } from "@/lib/nka/db";
import { hariIniWita, tanggalWita, waktuWita } from "@/lib/tampil";
import { PilihPj, UL, URL_NKA, angka, type Pilihan, type Rinci } from "./bersama";

/** Selesai tetapi masih perlu dilihat: kontrak yang hampir habis dan listing yang belum dibeli lagi. */
const dipantau = (u: Urusan) => u.habis || u.barang.some((b) => b.pantau && b.pantau.tone !== "pos");
const lewat = (u: Urusan) => urusanBerjalan(u.status) && u.batas < hariIniWita();
function Lencana({ u }: { u: Urusan }) {
    if (lewat(u)) return <StatusBadge tone="neg">Lewat batas tanggal</StatusBadge>;
    if (u.habis) return <StatusBadge tone="warn">{u.berlakuSampai! < hariIniWita() ? "Kontrak sudah habis" : "Kontrak hampir habis"}</StatusBadge>;
    // Listing dinilai dari pembeliannya: barang yang paling bermasalah yang disebut, bukan "Disetujui".
    const pantau = (["neg", "warn", "info"] as const).map((tone) => u.barang.filter((b) => b.pantau?.tone === tone)).find((x) => x.length > 0);
    if (pantau) return <StatusBadge tone={pantau[0].pantau!.tone} wrap>{u.barang.length > 1 ? `${angka(pantau.length)} dari ${angka(u.barang.length)} barang: ` : ""}{pantau[0].pantau!.label}</StatusBadge>;
    return <StatusBadge tone={STATUS_URUSAN[u.status].tone}>{STATUS_URUSAN[u.status].label}</StatusBadge>;
}
const ket = (u: Urusan) => `${JENIS_URUSAN[u.jenis]}, ${u.principal || "semua principal"}. ${u.pjNama}, ${urusanBerjalan(u.status) ? `batas ${tanggalWita(u.batas)}` : `selesai ${tanggalWita(u.putusTanggal)}${u.berlakuSampai ? `, berlaku sampai ${tanggalWita(u.berlakuSampai)}` : ""}`}`;

export function DaftarUrusan({ r, pilihan, onBuat, onSelesai }: { r: Rinci; pilihan?: Pilihan; onBuat: () => void; onSelesai: (teks: string) => void }) {
    const [buka, setBuka] = useState<string | null>(null), [semua, setSemua] = useState(false), utama = r.urusan.filter((u) => urusanBerjalan(u.status) || dipantau(u)), rows = semua ? r.urusan : utama, sisa = r.urusan.length - utama.length;
    return (
        <Section title="Urusan kantor pusat" subtitle={`${angka(r.akun.urusan)} berjalan`} actions={r.hak.kelola && <Button onClick={onBuat}>Buat urusan</Button>}>
            {r.urusan.length === 0 ? <EmptyState title="Belum ada urusan" message={r.hak.kelola ? "Catat negosiasi, listing, kontrak, atau persetujuan yang sedang dikerjakan." : undefined} /> : <>
                {rows.length === 0 && <div className="fi-sect-in"><p style={{ margin: 0 }}>Tidak ada urusan yang sedang berjalan.</p></div>}
                <ul aria-label="Urusan kantor pusat" style={UL}>{rows.map((u) => <li key={u.id}>
                    <ListItem current={buka === u.id} onClick={() => setBuka(buka === u.id ? null : u.id)} nama={u.judul} title={ket(u)} badge={<Lencana u={u} />} />
                    {buka === u.id && <IsiUrusan key={u.versi} u={u} r={r} pilihan={pilihan} onSelesai={onSelesai} />}
                </li>)}</ul>
                {sisa > 0 && !semua && <div className="fi-sect-in"><Button onClick={() => setSemua(true)}>Tampilkan {angka(sisa)} urusan yang sudah selesai</Button></div>}
            </>}
        </Section>
    );
}

const TOMBOL: Record<AksiUrusan, string> = { catat: "Tulis perkembangan", setujui: "Disetujui toko", tolak: "Ditolak toko", batal: "Batalkan urusan", buka: "Buka lagi" };
const RIWAYAT: Record<string, string> = { dibuat: "Dibuat", catat: "Perkembangan", setujui: "Disetujui toko", tolak: "Ditolak toko", batal: "Dibatalkan", buka: "Dibuka lagi" };
function IsiUrusan({ u, r, pilihan, onSelesai }: { u: Urusan; r: Rinci; pilihan?: Pilihan; onSelesai: (teks: string) => void }) {
    const [aksi, setAksi] = useState<AksiUrusan | null>(null), [riwayat, ulang] = useLoad(useCallback(() => baca(`${URL_NKA}?riwayat=${u.id}`, (j) => (j as unknown as { riwayat: Riwayat[] }).riwayat, "Riwayat gagal dimuat."), [u.id])), jalan = urusanBerjalan(u.status), teks = (v: unknown) => (typeof v === "string" ? v : "");
    return (
        <div className="fi-sect-in grid gap-3" style={{ borderBottom: "1px solid var(--line)" }}>
            <KeyValues align="start" items={[["Catatan terakhir", u.catatan || "Belum ada"], ...(u.dokumen ? [["Dokumen", u.dokumen] as [string, string]] : []), ["Dibuat", `${u.dibuatNama}, ${waktuWita(u.dibuatPada)}`]]} />
            {u.barang.length > 0 && <div className="grid gap-1"><b>Barang yang di-listing</b><ul aria-label="Barang yang di-listing" style={UL}>{u.barang.map((b) => (
                <li key={b.kode} className="flex flex-wrap items-center justify-between gap-2" style={{ padding: "6px 0" }}>
                    <span className="grid min-w-0" style={{ overflowWrap: "anywhere" }}><span>{b.nama} <span className="fi-kode">{b.kode}</span></span>
                        {b.pantau?.pertama && <span className="fi-small">Pertama dibeli {tanggalWita(b.pantau.pertama)}{b.pantau.lagi ? `, dibeli lagi ${tanggalWita(b.pantau.lagi)}` : ""}.</span>}</span>
                    {b.pantau && <StatusBadge tone={b.pantau.tone} wrap>{b.pantau.label}</StatusBadge>}
                </li>))}</ul>
                {u.status === "disetujui" && <p className="fi-small" style={{ margin: 0 }}>{u.barang[0].pantau ? `Dihitung dari faktur sejak ${tanggalWita(u.putusTanggal)}, dan dipantau ${HARI.pantau} hari sejak pembelian pertama.` : "Pembeliannya belum bisa dipantau karena belum ada kode Accurate yang disahkan di jaringan ini."}</p>}
            </div>}
            {r.hak.kelola && <div className="fi-btnrow">{(jalan ? ["catat", "setujui", "tolak", "batal"] as const : ["buka"] as const).map((a) => <Button key={a} variant={a === "catat" ? "primary" : a === "batal" ? "tertiary" : "secondary"} onClick={() => setAksi(a)}>{TOMBOL[a]}</Button>)}</div>}
            <div className="grid gap-1"><b>Riwayat</b>{riwayat.data ? <ul aria-label="Riwayat urusan" style={UL}>{riwayat.data.map((x) => <li key={x.id} className="fi-small" style={{ padding: "3px 0", overflowWrap: "anywhere" }}><b>{RIWAYAT[x.aksi] ?? x.aksi}</b>, {x.nama}, {waktuWita(x.pada)}{[teks(x.isi.catatan), teks(x.isi.dokumen)].filter(Boolean).map((t) => `. ${t}`).join("")}</li>)}</ul>
                : riwayat.status === "galat" ? <MessageStrip tone="neg">{riwayat.error} <Button variant="tertiary" onClick={ulang}>Coba lagi</Button></MessageStrip> : <span className="fi-small">Memuat riwayat</span>}</div>
            {aksi && <UbahUrusan u={u} aksi={aksi} pj={pilihan?.pj} onTutup={() => setAksi(null)} onSelesai={onSelesai} />}
        </div>
    );
}

function UbahUrusan({ u, aksi, pj, onTutup, onSelesai }: { u: Urusan; aksi: AksiUrusan; pj: Pilihan["pj"] | undefined; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const hariIni = hariIniWita(), [x, setX] = useState({ catatan: "", status: u.status === "menunggu" ? "menunggu" : "dikerjakan", batas: aksi === "buka" ? "" : u.batas, pjId: u.pjId, dokumen: "", tanggal: hariIni, berlakuSampai: "" }), set = (p: Partial<typeof x>) => setX((v) => ({ ...v, ...p }));
    const h = periksaUrusan(u, aksi, x, hariIni), atur = aksi === "catat" || aksi === "buka", setuju = aksi === "setujui";
    const jalan = async () => { await kirim(URL_NKA, { ubahUrusan: { id: u.id, aksi, versi: u.versi, ...x } }); onTutup(); onSelesai(`${u.judul}: ${{ catat: "perkembangannya tersimpan", setujui: "dicatat disetujui", tolak: "dicatat ditolak toko", batal: "dibatalkan", buka: "dibuka lagi" }[aksi]}.`); };
    const tanggal = (k: "batas" | "tanggal" | "berlakuSampai", label: string, wajib: boolean, help?: string) => <FormField label={label} required={wajib} help={help}>{(a) => <input {...a} type="date" className="fi-input" value={x[k]} onChange={(e) => set({ [k]: e.target.value })} />}</FormField>;
    return (
        <ConfirmDialog open onClose={onTutup} title={`${TOMBOL[aksi]}: ${u.judul}`} confirmLabel={{ catat: "Simpan perkembangan", setujui: "Simpan persetujuan", tolak: "Catat penolakan", batal: "Batalkan urusan", buka: "Buka lagi" }[aksi]} cancelLabel={aksi === "batal" ? "Kembali" : undefined}
            tone={aksi === "tolak" || aksi === "batal" ? "negative" : undefined} confirmDisabled={"galat" in h ? h.galat.error : undefined} onConfirm={jalan}>
            {setuju && <><FormField label="Nomor atau nama dokumen" required help="Dokumen persetujuan dari toko, supaya bisa dicari lagi.">{(a) => <input {...a} className="fi-input" maxLength={200} value={x.dokumen} onChange={(e) => set({ dokumen: e.target.value })} />}</FormField>
                <div className="grid gap-3 sm:grid-cols-2">{tanggal("tanggal", "Tanggal disetujui", true)}{tanggal("berlakuSampai", "Berlaku sampai", u.jenis === "kontrak", u.jenis === "kontrak" ? `Diingatkan ${HARI.kontrak} hari sebelumnya.` : "Boleh kosong.")}</div></>}
            <FormField label={setuju ? "Catatan" : aksi === "catat" ? "Perkembangan" : "Alasan"} required={!setuju} help={setuju ? "Boleh kosong." : `Minimal ${ALASAN_MIN} huruf.`}>{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={500} value={x.catatan} onChange={(e) => set({ catatan: e.target.value })} />}</FormField>
            {aksi === "catat" && <FormField label="Keadaannya" required>{(a) => <select {...a} className="fi-input" value={x.status} onChange={(e) => set({ status: e.target.value })}>{(["dikerjakan", "menunggu"] as const).map((s) => <option key={s} value={s}>{STATUS_URUSAN[s].label}</option>)}</select>}</FormField>}
            {atur && <div className="grid gap-3 sm:grid-cols-2">{tanggal("batas", "Batas tanggal", true)}<PilihPj pj={pj} nilai={x.pjId} ubah={(pjId) => set({ pjId })} /></div>}
        </ConfirmDialog>
    );
}
