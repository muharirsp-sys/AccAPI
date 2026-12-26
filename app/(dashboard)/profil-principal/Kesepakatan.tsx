/*
 * Tujuan: Profil Principal, bagian Kesepakatan (owner Q256): catatan rapat, janji yang disusun dari catatannya lalu diperiksa orang, konfirmasi, dan penanda selesai.
 * Caller: ./ProfilPrincipal. Dependensi: GET /api/profil-principal?bagian=kesepakatan, POST susun|kesepakatan|putus|janji. Main Functions: Kesepakatan (default), Satu, FormKesepakatan. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian, GARIS, Isian, POLOS, pesan } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, KeyValues, MessageStrip, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { JENIS_KESEPAKATAN, MAKS_JANJI, type Janji, type JenisKesepakatan } from "@/lib/profil-principal/aturan";
import type { Kesepakatan as Isi } from "@/lib/profil-principal/db";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import { angka, tindak, useProfil, type Dasar } from "./bersama";

type Pokok = { code: string; nama: string };
const STATUS = { draf: { label: "Belum dikonfirmasi", tone: "warn" }, berlaku: { label: "Berlaku", tone: "pos" }, batal: { label: "Dibatalkan", tone: "neu" } } as const;
export default function Kesepakatan({ hak, hariIni, kabar, jaga, buka, principal }: Dasar & { principal: string }) {
    const [load, ulang] = useProfil<{ rows: Isi[]; principal: Pokok[] }>({ bagian: "kesepakatan" }), d = load.data, [form, setForm] = useState<Isi | "baru" | null>(null), [putus, setPutus] = useState<{ k: Isi; berlaku: boolean } | null>(null), [salah, setSalah] = useState(""), [sibuk, setSibuk] = useState("");
    if (!d) return <Tunggu load={load} ulang={ulang} label="Kesepakatan" />;
    const rows = d.rows.filter((k) => !principal || k.principal === principal), nama = (c: string) => d.principal.find((p) => p.code === c)?.nama ?? c, jadi = (t: string) => { setSalah(""); ulang(); kabar(t); }, tombol = hak.catat ? <Button variant="primary" onClick={() => setForm("baru")}>Catat hasil rapat</Button> : undefined;
    async function tandai(k: Isi, j: Janji) {
        setSibuk(j.id); setSalah("");
        try { await tindak("janji", { id: k.id, janjiId: j.id, selesai: !j.selesai, versi: k.versi }); jadi(j.selesai ? "Janji dibuka lagi." : "Janji ditandai selesai."); } catch (e) { setSalah(pesan(e)); }
        setSibuk("");
    }
    return (
        <div className="grid gap-4">
            {salah && <MessageStrip tone="neg" title="Belum tersimpan." onClose={() => setSalah("")}>{salah}</MessageStrip>}
            <Section title="Kesepakatan dengan principal" subtitle="Janji baru diingatkan sesudah catatannya dikonfirmasi" actions={rows.length ? tombol : undefined}>
                <div className="fi-sect-in"><div style={{ maxWidth: 360 }}><FormField label="Principal">{(a) => <select {...a} className="fi-input" value={principal} onChange={(e) => buka("kesepakatan", e.target.value)}><option value="">Semua principal</option>{d.principal.map((p) => <option key={p.code} value={p.code}>{p.nama}</option>)}</select>}</FormField></div></div>
                {!rows.length ? <EmptyState title={principal ? `Belum ada kesepakatan dengan ${nama(principal)}` : "Belum ada kesepakatan yang dicatat"} message={hak.catat ? "Tempel catatan rapat, lalu periksa janji yang disusun darinya." : "Petugas mencatatnya sesudah rapat dengan principal."} action={tombol} />
                    : <ul style={POLOS}>{rows.map((k) => <li key={k.id} className="fi-sect-in" style={{ borderTop: "1px solid var(--line)", gap: 10 }}><Satu k={k} nama={nama(k.principal)} catat={hak.catat} hariIni={hariIni} sibuk={sibuk} onTandai={(j) => void tandai(k, j)} onUbah={() => setForm(k)} onPutus={(berlaku) => setPutus({ k, berlaku })} /></li>)}</ul>}
            </Section>
            {form && <FormKesepakatan awal={form === "baru" ? null : form} pokok={d.principal} principal={principal} hariIni={hariIni} jaga={jaga} onTutup={() => setForm(null)} onJadi={() => { setForm(null); jadi("Catatan rapat tersimpan. Konfirmasi supaya janjinya diingatkan."); }} />}
            <ConfirmDialog open={putus !== null} onClose={() => setPutus(null)} title={putus?.berlaku ? "Konfirmasi kesepakatan ini?" : "Batalkan kesepakatan ini?"} description={putus?.berlaku ? "Sesudah dikonfirmasi isinya tidak bisa diubah, dan janjinya diingatkan menjelang batas waktunya." : "Janjinya tidak diingatkan lagi. Catatan dan alasannya tetap tersimpan."} facts={putus ? [["Principal", nama(putus.k.principal)], ["Judul", putus.k.judul], ["Janji", `${angka(putus.k.janji.length)}, ${angka(putus.k.janji.filter((j) => !j.batas).length)} tanpa batas waktu`]] : []} factsAlign="start" reason={putus && !putus.berlaku ? { label: "Alasannya" } : undefined}
                confirmLabel={putus?.berlaku ? "Konfirmasi" : "Batalkan kesepakatan"} cancelLabel="Kembali" tone={putus?.berlaku ? "primary" : "negative"} onConfirm={async (alasan) => { const x = putus!; await tindak("putus", { id: x.k.id, putusan: x.berlaku ? "berlaku" : "batal", alasan, versi: x.k.versi }); setPutus(null); jadi(x.berlaku ? "Kesepakatan berlaku." : "Kesepakatan dibatalkan."); }} />
        </div>
    );
}
function Satu({ k, nama, catat, hariIni, sibuk, onTandai, onUbah, onPutus }: { k: Isi; nama: string; catat: boolean; hariIni: string; sibuk: string; onTandai: (j: Janji) => void; onUbah: () => void; onPutus: (berlaku: boolean) => void }) {
    const [buka, setBuka] = useState(k.status === "draf" || k.terbuka > 0);
    const oleh = (j: Janji) => `${j.pihak === "kita" ? "Dikerjakan kita" : `Dikerjakan ${nama}`}${j.pic ? `, ${j.pic}` : ""}. ${j.selesai ? `Selesai ${tanggalWita(j.selesai)}, ditandai ${j.selesaiNama}` : j.batas ? `Batas ${tanggalWita(j.batas)}` : "Tanpa batas waktu"}`;
    return <>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "start", gap: "6px 16px" }}><div style={{ minWidth: 0 }}><h3 className="fi-title-3" style={{ margin: 0, overflowWrap: "anywhere" }}>{k.judul}</h3><span className="fi-small fi-muted">{nama}, {JENIS_KESEPAKATAN[k.jenis].toLowerCase()}, {tanggalWita(k.tanggal)}</span></div>
            <span className="fi-btnrow">{k.lewat > 0 && <StatusBadge tone="neg">{angka(k.lewat)} janji lewat</StatusBadge>}<StatusBadge tone={STATUS[k.status].tone}>{STATUS[k.status].label}</StatusBadge></span></div>
        {k.status === "batal" && <p style={{ margin: 0 }}>Dibatalkan {k.batalNama}: {k.batalAlasan}</p>}
        {buka && <>
            {k.janji.length > 0 && <ul aria-label={`Janji ${k.judul}`} style={POLOS}>{k.janji.map((j) => <li key={j.id} style={GARIS}>
                {k.status === "berlaku" && catat ? <label className="fi-check" style={{ alignItems: "flex-start", width: "100%" }}><input type="checkbox" checked={j.selesai !== null} disabled={sibuk !== ""} onChange={() => onTandai(j)} /><span className="grid" style={{ minWidth: 0 }}><span style={{ overflowWrap: "anywhere", textDecoration: j.selesai ? "line-through" : undefined }}>{j.isi}</span><span className="fi-small fi-muted">{oleh(j)}{!j.selesai && j.batas && j.batas < hariIni && ", sudah lewat"}</span></span></label>
                    : <><span style={{ overflowWrap: "anywhere" }}>{j.isi}</span><br /><span className="fi-small fi-muted">{oleh(j)}</span></>}</li>)}</ul>}
            <details><summary className="fi-small" style={{ padding: "13px 0", cursor: "pointer" }}>Catatan rapat lengkap</summary><p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{k.notulen}</p></details>
            <KeyValues align="start" items={[...(k.peserta ? [["Peserta", k.peserta] as [string, string]] : []), ["Dicatat", k.dibuatNama], ...(k.konfirmasiNama ? [["Dikonfirmasi", `${k.konfirmasiNama}, ${waktuWita(k.konfirmasiPada!)}`] as [string, string]] : [])]} />
        </>}
        <div className="fi-btnrow">{catat && k.status === "draf" && <><Button variant="primary" onClick={() => onPutus(true)}>Konfirmasi</Button><Button onClick={onUbah}>Ubah</Button></>}{catat && k.status !== "batal" && <Button variant="tertiary" onClick={() => onPutus(false)}>Batalkan</Button>}<Button variant="tertiary" aria-expanded={buka} onClick={() => setBuka(!buka)}>{buka ? "Ringkas" : `Lihat isi (${angka(k.janji.length)} janji)`}</Button></div>
    </>;
}

type Isian1 = Pick<Janji, "id" | "isi" | "pic" | "pihak"> & { batas: string };
const kosong = (): Isian1 => ({ id: crypto.randomUUID(), isi: "", pic: "", pihak: "kita", batas: "" });
function FormKesepakatan({ awal, pokok, principal, hariIni, jaga, onTutup, onJadi }: { awal: Isi | null; pokok: Pokok[]; principal: string; hariIni: string; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const [semula] = useState(() => ({ principal: awal?.principal ?? principal, jenis: awal?.jenis ?? "rapat" as JenisKesepakatan, judul: awal?.judul ?? "", tanggal: awal?.tanggal ?? hariIni, peserta: awal?.peserta ?? "", notulen: awal?.notulen ?? "", janji: (awal?.janji ?? []).map((j): Isian1 => ({ id: j.id, isi: j.isi, pic: j.pic, pihak: j.pihak, batas: j.batas ?? "" })) }));
    const [f, setF] = useState(semula), [id] = useState(() => awal?.id ?? crypto.randomUUID()), [ket, setKet] = useState(""), [sibuk, setSibuk] = useState(false), ganti = (i: number, x: Partial<Isian1>) => setF({ ...f, janji: f.janji.map((j, n) => (n === i ? { ...j, ...x } : j)) });
    async function susun() {
        setSibuk(true); setKet("");
        try {
            const h = await tindak("susun", { principal: f.principal, tanggal: f.tanggal, notulen: f.notulen }) as unknown as { janji: Omit<Janji, "id" | "selesai" | "selesaiNama">[] }, ada = new Set(f.janji.map((j) => j.isi.trim())), baru = h.janji.filter((j) => !ada.has(j.isi)).slice(0, MAKS_JANJI - f.janji.length);
            setF({ ...f, janji: [...f.janji, ...baru.map((j): Isian1 => ({ ...kosong(), ...j, batas: j.batas ?? "" }))] });
            setKet(baru.length ? `${baru.length} janji ditemukan di catatannya. Periksa isi, yang mengerjakan, dan batas waktunya.` : "Tidak ada kalimat baru yang terbaca sebagai janji. Tambahkan sendiri bila ada.");
        } catch (e) { setKet(pesan(e)); }
        setSibuk(false);
    }
    return (
        <DialogIsian jaga={jaga} terisi={JSON.stringify(f) !== JSON.stringify(semula)} open onClose={onTutup} title={awal ? "Ubah catatan rapat" : "Catat hasil rapat"} confirmLabel="Simpan" confirmDisabled={!f.principal ? "Pilih principalnya" : !f.judul.trim() ? "Isi judulnya" : !f.tanggal || f.tanggal > hariIni ? "Periksa tanggal rapatnya" : !f.notulen.trim() ? "Isi catatan rapatnya" : f.janji.some((j) => !j.isi.trim()) ? "Ada janji yang belum diisi" : undefined}
            onConfirm={async () => { await tindak("kesepakatan", { id, ...f, janji: f.janji.map((j) => ({ ...j, batas: j.batas || null })), versi: awal?.versi ?? "" }); onJadi(); }}>
            <Isian>
                <FormField label="Principal" required>{(a) => <select {...a} className="fi-input" disabled={awal !== null} value={f.principal} onChange={(e) => setF({ ...f, principal: e.target.value })}><option value="">Pilih principal</option>{pokok.map((p) => <option key={p.code} value={p.code}>{p.nama}</option>)}</select>}</FormField>
                <FormField label="Tentang" required>{(a) => <select {...a} className="fi-input" value={f.jenis} onChange={(e) => setF({ ...f, jenis: e.target.value as JenisKesepakatan })}>{(Object.keys(JENIS_KESEPAKATAN) as JenisKesepakatan[]).map((j) => <option key={j} value={j}>{JENIS_KESEPAKATAN[j]}</option>)}</select>}</FormField>
                <FormField label="Judul" required>{(a) => <input {...a} className="fi-input" maxLength={160} value={f.judul} onChange={(e) => setF({ ...f, judul: e.target.value })} />}</FormField>
                <FormField label="Tanggal rapat" required>{(a) => <input {...a} type="date" className="fi-input" max={hariIni} value={f.tanggal} onChange={(e) => setF({ ...f, tanggal: e.target.value })} />}</FormField>
            </Isian>
            <FormField label="Peserta">{(a) => <input {...a} className="fi-input" maxLength={500} value={f.peserta} onChange={(e) => setF({ ...f, peserta: e.target.value })} />}</FormField>
            <FormField label="Catatan rapat" required help="Tulis satu keputusan atau janji tiap baris.">{(a) => <textarea {...a} className="fi-input" rows={6} maxLength={20000} value={f.notulen} onChange={(e) => setF({ ...f, notulen: e.target.value })} />}</FormField>
            <div className="fi-btnrow"><Button busy={sibuk} disabled={!f.notulen.trim()} disabledReason="Isi catatan rapatnya dulu" onClick={() => void susun()}>Susun janji dari catatan</Button><Button variant="tertiary" disabled={f.janji.length >= MAKS_JANJI} disabledReason={`Paling banyak ${MAKS_JANJI} janji`} onClick={() => setF({ ...f, janji: [...f.janji, kosong()] })}>Tambah janji</Button></div>
            <div role="status" className="fi-small">{ket}</div>
            {f.janji.length > 0 && <ol aria-label="Janji" style={{ ...POLOS, display: "grid", gap: 12 }}>{f.janji.map((j, i) => <li key={j.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 10, display: "grid", gap: 8 }}>
                <FormField label={`Janji ${i + 1}`} required>{(a) => <textarea {...a} className="fi-input" rows={2} maxLength={300} value={j.isi} onChange={(e) => ganti(i, { isi: e.target.value })} />}</FormField>
                <div className="grid gap-3 sm:grid-cols-3"><FormField label="Dikerjakan">{(a) => <select {...a} className="fi-input" value={j.pihak} onChange={(e) => ganti(i, { pihak: e.target.value as Janji["pihak"] })}><option value="kita">Kita</option><option value="principal">Principal</option></select>}</FormField>
                    <FormField label="Nama orangnya">{(a) => <input {...a} className="fi-input" maxLength={80} value={j.pic} onChange={(e) => ganti(i, { pic: e.target.value })} />}</FormField><FormField label="Batas waktu">{(a) => <input {...a} type="date" className="fi-input" value={j.batas} onChange={(e) => ganti(i, { batas: e.target.value })} />}</FormField></div>
                <div><Button variant="tertiary" aria-label={`Hapus janji ${i + 1}`} onClick={() => setF({ ...f, janji: f.janji.filter((_, n) => n !== i) })}>Hapus janji ini</Button></div>
            </li>)}</ol>}
        </DialogIsian>
    );
}
