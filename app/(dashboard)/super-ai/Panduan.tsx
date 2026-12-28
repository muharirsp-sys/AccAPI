/*
 * Tujuan: SOP yang dipakai SuPer AI (owner Q423, Q425, Q744-Q750, Q884): semua akun membaca yang berlaku; penanggung jawab menulis draf, mengesahkan versi yang dibacanya, mencabut, dan menutup laporan jawaban.
 * Caller: ./SuperAi.tsx. Dependensi: /api/super-ai/{panduan,umpan}. Main Functions: Panduan (default), FormulirSop, Laporan. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, EmptyState, ErrorState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, Skeleton, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useLoad } from "@/components/fiori/interactive";
import { baca } from "@/app/(dashboard)/principal-order/bersama";
import { kirimAi } from "@/components/super-ai/kirim";
import type { superAiPanduan, superAiUmpan } from "@/db/schema";
import { NILAI } from "@/lib/super-ai/aturan";
import { tanggalWita, waktuWita } from "@/lib/tampil";

const URL_SOP = "/api/super-ai/panduan", NADA: Record<string, [Tone, string]> = { draf: ["warn", "Draf"], terbit: ["pos", "Disetujui"], dicabut: ["neu", "Dicabut"] };
type Sop = Omit<typeof superAiPanduan.$inferSelect, "dibuatPada" | "disahkanPada"> & { dibuatPada: string; disahkanPada: string | null };
type Data = { berlaku: { id: string; judul: string; isi: string; sumber: string }[]; semua: Sop[] | null };
type Umpan = Omit<typeof superAiUmpan.$inferSelect, "pada" | "ditutupPada"> & { pada: string; ditutupPada: string | null };
const masa = (s: Sop) => `${tanggalWita(s.berlakuMulai)}${s.berlakuSampai ? ` sampai ${tanggalWita(s.berlakuSampai)}` : ", tanpa batas"}`;

export default function Panduan({ kelola }: { kelola: boolean }) {
    const [load, ulang] = useLoad(useCallback(() => baca(URL_SOP, (j) => j as unknown as Data, "SOP gagal dimuat."), [])), [tulis, setTulis] = useState<Sop | "baru" | null>(null), [putus, setPutus] = useState<{ s: Sop; aksi: "terbit" | "cabut" } | null>(null), [kabar, setKabar] = useState(""), d = load.data;
    if (!d) return load.status === "galat" ? <ErrorState title="SOP belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={6} label="Memuat SOP" />;
    const aksi = (s: Sop) => <span className="fi-btnrow">
        {s.status === "draf" && <><Button variant="primary" aria-label={`Setujui ${s.kode} versi ${s.versi}`} onClick={() => setPutus({ s, aksi: "terbit" })}>Baca dan setujui…</Button><Button aria-label={`Ubah draf ${s.kode}`} onClick={() => setTulis(s)}>Ubah…</Button></>}
        {s.status === "terbit" && <><Button aria-label={`Buat versi baru ${s.kode}`} onClick={() => setTulis(s)}>Versi baru…</Button><Button variant="tertiary" aria-label={`Cabut ${s.kode} versi ${s.versi}`} onClick={() => setPutus({ s, aksi: "cabut" })}>Cabut…</Button></>}
    </span>;
    return (
        <div className="grid gap-3">
            {kabar && <MessageStrip tone="pos" onClose={() => setKabar("")}>{kabar}</MessageStrip>}
            <Section id="berlaku" title="SOP yang berlaku" subtitle={`${d.berlaku.length} SOP`} actions={kelola && <Button variant="primary" onClick={() => setTulis("baru")}>Tulis SOP…</Button>}>
                {d.berlaku.length === 0 ? <EmptyState title="Belum ada SOP yang disetujui" message="Sampai ada, SuPer AI menjawab dari Kamus KPI dan panduan bawaan aplikasi." /> : <div className="fi-sect-in fi-asisten-sop">{d.berlaku.map((a) => <details key={a.id}><summary>{a.judul}</summary><p style={{ whiteSpace: "pre-line" }}>{a.isi}</p><small className="fi-subtle">{a.sumber}</small></details>)}</div>}
            </Section>
            {d.semua && <Section id="versi" title="Semua versi" subtitle={`${d.semua.filter((s) => s.status === "draf").length} menunggu persetujuan`}>
                <ResponsiveTable<Sop> title="Semua versi" rows={d.semua} rowKey={(s) => String(s.id)} empty={{ title: "Belum ada SOP" }}
                    columns={[{ key: "judul", header: "SOP", cell: (s) => <><b>{s.judul}</b><span className="fi-small" style={{ display: "block" }}>{s.kode} versi {s.versi}, {s.bagian}</span></> }, { key: "masa", header: "Berlaku", cell: masa, secondary: true },
                        { key: "ai", header: "Dikirim ke AI", cell: (s) => (s.bolehAi ? "Boleh" : "Tidak"), secondary: true }, { key: "status", header: "Status", cell: (s) => <StatusBadge tone={NADA[s.status][0]}>{NADA[s.status][1]}</StatusBadge> }, { key: "aksi", header: "Tindakan", cell: aksi }]}
                    mobileItem={(s) => <div><ListItem doc={`${s.kode} versi ${s.versi}`} title={s.judul} meta={masa(s)} badge={<StatusBadge tone={NADA[s.status][0]}>{NADA[s.status][1]}</StatusBadge>} /><div className="px-3">{aksi(s)}</div></div>} />
            </Section>}
            {kelola && <Laporan />}
            {tulis && <FormulirSop s={tulis === "baru" ? null : tulis} onTutup={() => setTulis(null)} onSelesai={(t) => { setTulis(null); setKabar(t); ulang(); }} />}
            {putus && <ConfirmDialog open onClose={() => setPutus(null)} factsAlign="start" confirmLabel={putus.aksi === "terbit" ? "Setujui" : "Cabut"} tone={putus.aksi === "cabut" ? "negative" : undefined}
                title={putus.aksi === "terbit" ? `Setujui ${putus.s.kode} versi ${putus.s.versi}?` : `Cabut ${putus.s.kode} versi ${putus.s.versi}?`}
                facts={putus.aksi === "terbit" ? [["Judul", putus.s.judul], ["Isi", <span key="isi" style={{ whiteSpace: "pre-line" }}>{putus.s.isi}</span>], ...(["pengecualian", "pemilik", "dokumen"] as const).flatMap((k) => (putus.s[k] ? [[{ pengecualian: "Pengecualian", pemilik: "Pemilik proses", dokumen: "Dokumen pendukung" }[k], putus.s[k]] as [string, string]] : [])), ["Berlaku", masa(putus.s)], ["Dikirim ke AI", putus.s.bolehAi ? "Boleh. Isinya sudah dipastikan tanpa nama, dokumen asli, dan nominal" : "Tidak, hanya ditampilkan"], ["Ditulis", `${putus.s.dibuatNama}, ${waktuWita(putus.s.dibuatPada)}`], ["Akibat", "Menjadi jawaban resmi mulai tanggal berlakunya dan menggantikan versi sebelumnya"]]
                    : [["Akibat", "SuPer AI berhenti memakai versi ini. Bila versi sebelumnya masih berlaku, versi itu dipakai lagi"]]}
                onConfirm={async () => { await kirimAi(URL_SOP, { id: putus.s.id, aksi: putus.aksi, dilihat: putus.s.dibuatPada }, "PATCH"); setKabar(`${putus.s.kode} versi ${putus.s.versi}: ${putus.aksi === "terbit" ? "disetujui" : "dicabut"}.`); setPutus(null); ulang(); }} />}
        </div>
    );
}

function FormulirSop({ s, onTutup, onSelesai }: { s: Sop | null; onTutup: () => void; onSelesai: (teks: string) => void }) {
    const [f, setF] = useState({ kode: s?.kode ?? "", judul: s?.judul ?? "", bagian: s?.bagian ?? "", pemilik: s?.pemilik ?? "", isi: s?.isi ?? "", pengecualian: s?.pengecualian ?? "", dokumen: s?.dokumen ?? "", berlakuMulai: s?.status === "draf" ? s.berlakuMulai : "", berlakuSampai: s?.status === "draf" ? s.berlakuSampai ?? "" : "", bolehAi: s?.status === "draf" ? s.bolehAi : false });
    const isi = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
    return <ConfirmDialog open onClose={onTutup} title={!s ? "Tulis SOP" : s.status === "draf" ? `Ubah draf ${s.kode}` : `Versi baru ${s.kode}`} confirmLabel="Simpan draf" facts={[]}
        onConfirm={async () => { const h = await kirimAi(URL_SOP, f); onSelesai(`${f.kode.toUpperCase()} versi ${h.versi} tersimpan sebagai draf. Baca sekali lagi sebelum disetujui.`); }}>
        <div className="grid gap-3">
            <FormField label="Kode" required help="Tetap sama untuk semua versinya, misalnya GDG-01.">{(a) => <input {...a} className="fi-input" maxLength={30} readOnly={Boolean(s)} value={f.kode} onChange={isi("kode")} />}</FormField>
            <FormField label="Judul" required help="Tulis seperti orang bertanya.">{(a) => <input {...a} className="fi-input" maxLength={120} value={f.judul} onChange={isi("judul")} />}</FormField>
            <FormField label="Bagian penanggung jawab" required>{(a) => <input {...a} className="fi-input" maxLength={60} value={f.bagian} onChange={isi("bagian")} />}</FormField>
            <FormField label="Pemilik proses" help="Jabatan yang memastikan cara kerjanya tetap benar, bukan nama orang.">{(a) => <input {...a} className="fi-input" maxLength={80} value={f.pemilik} onChange={isi("pemilik")} />}</FormField>
            <FormField label="Isi" required help="Satu langkah per baris. Awali dengan nomor bila berurutan.">{(a) => <textarea {...a} className="fi-input" rows={9} maxLength={8000} value={f.isi} onChange={isi("isi")} />}</FormField>
            <FormField label="Pengecualian yang dibolehkan" help="Kapan boleh berbeda dari langkah di atas, dan siapa yang mengizinkan.">{(a) => <textarea {...a} className="fi-input" rows={3} maxLength={2000} value={f.pengecualian} onChange={isi("pengecualian")} />}</FormField>
            <FormField label="Dokumen pendukung" help="Formulir atau surat yang dipakai bersama SOP ini.">{(a) => <input {...a} className="fi-input" maxLength={500} value={f.dokumen} onChange={isi("dokumen")} />}</FormField>
            <FormField label="Berlaku mulai" required>{(a) => <input {...a} type="date" className="fi-input" value={f.berlakuMulai} onChange={isi("berlakuMulai")} />}</FormField>
            <FormField label="Berlaku sampai" help="Kosongkan bila tanpa batas.">{(a) => <input {...a} type="date" className="fi-input" value={f.berlakuSampai} onChange={isi("berlakuSampai")} />}</FormField>
            <label className="fi-check"><input type="checkbox" checked={f.bolehAi} onChange={(e) => setF((x) => ({ ...x, bolehAi: e.target.checked }))} />Isinya tanpa nama orang atau toko, dokumen asli, dan nominal, jadi boleh dikirim ke AI untuk dirangkum</label>
        </div>
    </ConfirmDialog>;
}

function Laporan() {
    const [load, ulang] = useLoad(useCallback(() => baca("/api/super-ai/umpan", (j) => (j as unknown as { rows: Umpan[] }).rows, "Laporan gagal dimuat."), [])), [tutup, setTutup] = useState<Umpan | null>(null), d = load.data;
    return <Section id="laporan" title="Laporan jawaban" subtitle={d ? `${d.filter((u) => u.status === "menunggu").length} menunggu diperiksa` : undefined}>
        {!d ? load.status === "galat" ? <ErrorState title="Laporan belum bisa ditampilkan" message={load.error} onRetry={ulang} /> : <Skeleton rows={3} label="Memuat laporan" />
            : <ResponsiveTable<Umpan> title="Laporan jawaban" rows={d} rowKey={(u) => String(u.id)} empty={{ title: "Belum ada laporan", message: "Jawaban yang dilaporkan keliru atau belum ada panduannya muncul di sini." }}
                columns={[{ key: "tanya", header: "Pertanyaan", cell: (u) => <><b>{u.pertanyaan}</b><span className="fi-small" style={{ display: "block" }}>{u.nama}, {waktuWita(u.pada)}</span></> }, { key: "nilai", header: "Dilaporkan sebagai", cell: (u) => NILAI[u.nilai].label, secondary: true },
                    { key: "status", header: "Status", cell: (u) => (u.status === "selesai" ? <StatusBadge tone="pos">Selesai</StatusBadge> : <Button aria-label={`Tutup laporan ${u.pertanyaan}`} onClick={() => setTutup(u)}>Periksa…</Button>) }]}
                mobileItem={(u) => <div><ListItem nama={NILAI[u.nilai].label} title={u.pertanyaan} meta={`${u.nama}, ${waktuWita(u.pada)}`} />{u.status === "menunggu" && <span className="fi-btnrow px-3"><Button onClick={() => setTutup(u)}>Periksa…</Button></span>}</div>}
                rincian={{ nama: (u) => u.pertanyaan, isi: (u) => <KeyValues align="start" items={[["Jawaban", <span key="j" style={{ whiteSpace: "pre-line" }}>{u.jawaban || "Tidak ada"}</span>], ["Yang seharusnya", u.catatan || "Tidak ditulis"], ...(u.hasil ? [["Hasil pemeriksaan", `${u.hasil} (${u.ditutupNama})`] as [string, string]] : [])]} /> }} />}
        {tutup && <ConfirmDialog open onClose={() => setTutup(null)} title="Tutup laporan ini?" factsAlign="start" confirmLabel="Tutup laporan" reason={{ label: "Hasil pemeriksaan", min: 5 }} facts={[["Pertanyaan", tutup.pertanyaan], ["Jawaban", tutup.jawaban || "Tidak ada"], ["Yang seharusnya", tutup.catatan || "Tidak ditulis"]]}
            onConfirm={async (hasil) => { await kirimAi("/api/super-ai/umpan", { id: tutup.id, hasil }, "PATCH"); setTutup(null); ulang(); }} />}
    </Section>;
}
