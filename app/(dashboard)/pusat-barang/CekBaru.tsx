/*
 * Tujuan: Barang baru (P1.2, owner Q94, Q99, Q155): bandingkan dengan semua barang Accurate dulu, lalu jadikan kemasan dari barang yang sama atau barang sementara
 *   sampai Admin Master menghubungkannya ke kode Accurate. Kemiripan hanya petunjuk; tidak ada yang digabung sendiri.
 * Caller: ./PusatBarang. Dependensi: GET|POST /api/pusat-barang, ./bersama. Main Functions: CekBaru (default), Sementara, DialogFinal. Side Effects: HTTP.
 */
"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Button, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge, type Tone } from "@/components/fiori/core";
import { ConfirmDialog, FormField } from "@/components/fiori/interactive";
import { CATATAN_MIN, IZIN_PB, LABEL_SEMENTARA, LABEL_TINGKAT, type Banding, type StatusSementara, type Tingkat } from "@/lib/pusat-barang/aturan";
import type { BarisSementara, KodeAsing, PilihanBarang } from "@/lib/pusat-barang/db";
import { hariIniWita, waktuWita } from "@/lib/tampil";
import { angkaIsian, PilihBarang, PilihPrincipal, Tunggu, tindak, useBagian, useSebagian, type Bersama } from "./bersama";

const NADA: Record<Tingkat, Tone> = { sama: "neg", bertentangan: "neg", ganti_nama: "warn", mirip: "info", ukuran_lain: "neu" }, NADA_S: Record<StatusSementara, Tone> = { menunggu: "warn", final: "pos", batal: "neu" };
const KOSONG = { principal: "", nama: "", barcode: "", kodePrincipal: "", isi: "", satuan: "", harga: "", keterangan: "" };
type Isian = typeof KOSONG;
/** Mengubah salah satunya membuat hasil perbandingan basi. */
const DIBANDINGKAN = ["principal", "nama", "barcode", "kodePrincipal", "isi", "harga"] as const;
type Hasil = { diperiksa: number; berbarcode: number; hasil: Banding[] };
type Berkas = { id: string; berkas: string; baris: number };

export default function CekBaru({ izin, principal, berubah, asal }: Bersama & { asal: KodeAsing | null }) {
    const [f, setF] = useState<Isian>(() => asal ? { ...KOSONG, principal: principal.find((p) => p.toUpperCase() === asal.principal) ?? "", nama: asal.nama, kodePrincipal: asal.kode } : KOSONG);
    const [cek, setCek] = useState<{ f: Isian; h: Hasil } | null>(null), [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState(""), [kemasan, setKemasan] = useState<Banding | null>(null), [buat, setBuat] = useState(false), [putaran, setPutaran] = useState(0);
    const isi = (k: keyof Isian) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }), usul = izin.includes(IZIN_PB.usul);
    const kurang = !f.principal ? "Pilih principalnya" : f.nama.trim().length < 3 ? "Isi nama barang" : !f.kodePrincipal.trim() ? "Isi kode principal"
        : f.isi.trim() && angkaIsian(f.isi) === null ? "Isi per karton harus angka" : f.harga.trim() && angkaIsian(f.harga) === null ? "Harga harus angka" : undefined, segar = cek !== null && DIBANDINGKAN.every((k) => cek.f[k] === f[k]);
    const jalan = async (e: FormEvent) => {
        e.preventDefault(); setSibuk(true); setGalat("");
        try { setCek({ f, h: await tindak("cek", { principal: f.principal, nama: f.nama, barcode: f.barcode, kodePrincipal: f.kodePrincipal, isi: angkaIsian(f.isi), harga: angkaIsian(f.harga) }) as Hasil }); }
        catch (x) { setGalat(x instanceof Error ? x.message : "Gagal memeriksa."); } finally { setSibuk(false); }
    };
    const selesai = (teks: string) => { setF(KOSONG); setCek(null); setPutaran((n) => n + 1); berubah(teks); };
    return (
        <div className="grid gap-3">
            <Section id="cek" title="Cek sebelum membuat barang" subtitle="Dibandingkan dengan semua barang di Accurate">
                <form className="fi-sect-in grid gap-3" onSubmit={jalan}>
                    <div className="grid gap-3 md:grid-cols-2">
                        <PilihPrincipal daftar={principal} nilai={f.principal} onUbah={(v) => setF({ ...f, principal: v })} required />
                        <FormField label="Kode principal" required help="Seperti tertulis di pesanan atau faktur principal.">{(a) => <input {...a} className="fi-input" value={f.kodePrincipal} onChange={isi("kodePrincipal")} />}</FormField>
                        <FormField label="Nama barang" required help="Lengkap dengan ukuran dan isi karton, misalnya SHAMPOO MELATI 70ML 48BTL.">{(a) => <input {...a} className="fi-input" value={f.nama} onChange={isi("nama")} />}</FormField>
                        <FormField label="Barcode" help="Angka di bawah garis barcode. Kosongkan hanya bila kemasannya memang tidak punya barcode.">{(a) => <input {...a} inputMode="numeric" className="fi-input" value={f.barcode} onChange={isi("barcode")} />}</FormField>
                        <FormField label="Isi per karton">{(a) => <input {...a} inputMode="decimal" className="fi-input" value={f.isi} onChange={isi("isi")} />}</FormField>
                        <FormField label="Harga jual per satuan terkecil">{(a) => <input {...a} inputMode="decimal" className="fi-input" value={f.harga} onChange={isi("harga")} />}</FormField>
                    </div>
                    {galat && <MessageStrip tone="neg" title="Belum bisa diperiksa.">{galat}</MessageStrip>}
                    <span className="fi-btnrow"><Button type="submit" variant="primary" busy={sibuk} disabled={Boolean(kurang)} disabledReason={kurang}>Bandingkan</Button></span>
                </form>
            </Section>
            {cek && <Section id="hasil" title="Hasil perbandingan" subtitle={`${cek.h.hasil.length} barang perlu dilihat dari ${cek.h.diperiksa.toLocaleString("id-ID")}`}>
                <div className="fi-sect-in grid gap-3">
                    {!segar && <MessageStrip tone="warn" title="Isiannya sudah berubah.">Bandingkan lagi sebelum melanjutkan.</MessageStrip>}
                    {f.barcode && cek.h.berbarcode < cek.h.diperiksa / 2 && <MessageStrip tone="info">Baru {cek.h.berbarcode.toLocaleString("id-ID")} barang yang punya barcode, jadi barcode yang tidak ketemu belum berarti barangnya baru. Perhatikan juga nama dan ukurannya.</MessageStrip>}
                    {cek.h.hasil.length === 0 && <MessageStrip tone="pos" title="Tidak ada yang mirip.">Lanjutkan dengan barang sementara.</MessageStrip>}
                    <ul aria-label="Barang yang mirip" className="grid gap-3" style={{ listStyle: "none", padding: 0, margin: 0 }}>{cek.h.hasil.map((h) => (
                        <li key={h.no} className="grid gap-1" style={{ borderBottom: "1px solid var(--line)", paddingBottom: 12 }}>
                            <span className="fi-btnrow" style={{ justifyContent: "space-between" }}><b>{h.no} {h.nama}</b><StatusBadge tone={NADA[h.tingkat]}>{LABEL_TINGKAT[h.tingkat]}</StatusBadge></span>
                            <span className="fi-small">{h.sama.join(", ")}{h.beda.length > 0 && <span className="fi-why">{h.sama.length ? ". " : ""}{h.beda.join(", ")}</span>}{h.nonaktif && ". Nonaktif di Accurate"}</span>
                            {usul && segar && !h.nonaktif && <span><Button aria-label={`Kemasan dari ${h.no}`} onClick={() => setKemasan(h)}>Ini kemasan barang tersebut…</Button></span>}
                        </li>))}</ul>
                    {usul && <span className="fi-btnrow"><Button variant="primary" disabled={!segar} disabledReason={segar ? undefined : "Bandingkan lagi dulu"} onClick={() => setBuat(true)}>Memang barang baru…</Button></span>}
                </div>
            </Section>}
            <Sementara key={putaran} izin={izin} berubah={berubah} />
            {kemasan && <ConfirmDialog open onClose={() => setKemasan(null)} title={`Usulkan kemasan dari ${kemasan.no}?`} confirmLabel="Usulkan" factsAlign="start"
                facts={[["Barang di Accurate", `${kemasan.no} ${kemasan.nama}`], ["Kemasan", f.nama], ["Kode principal", f.kodePrincipal], ...(kemasan.beda.length ? [["Perbedaan", kemasan.beda.join(", ")] as [string, string]] : []),
                    ["Akibat", "Admin Master memeriksanya dulu. Sesudah disahkan, kode principal ini menunjuk barang yang sama"]]}
                onConfirm={async () => { await tindak("kemasan_buat", { itemNo: kemasan.no, principal: f.principal, kodePrincipal: f.kodePrincipal, nama: f.nama, barcode: f.barcode, isiKarton: angkaIsian(f.isi), berlakuSejak: hariIniWita(), catatan: "" }); setKemasan(null); selesai("Kemasan diusulkan. Menunggu pengesahan Admin Master."); }} />}
            {buat && <ConfirmDialog open onClose={() => setBuat(false)} title="Buat barang sementara?" confirmLabel="Buat" factsAlign="start"
                facts={[["Principal", f.principal], ["Kode principal", f.kodePrincipal], ["Nama", f.nama], ["Barcode", f.barcode || "Tidak ada"], ["Akibat", "Barang dicatat supaya Admin Master membuatkan kode resminya di Accurate. Sampai itu terhubung, pesanan yang memuat barang ini masih tertahan"]]}
                onConfirm={async () => { const h = await tindak("sementara_buat", { principal: f.principal, kodePrincipal: f.kodePrincipal, nama: f.nama, barcode: f.barcode, satuan: f.satuan, isiKarton: angkaIsian(f.isi), harga: angkaIsian(f.harga), keterangan: f.keterangan }); setBuat(false); selesai(`Barang sementara ${h.kode} dibuat.`); }}>
                <FormField label="Satuan pesanan" help="Satuan di berkas principal, misalnya PCS atau KRT.">{(a) => <input {...a} className="fi-input" value={f.satuan} onChange={isi("satuan")} />}</FormField>
                <FormField label="Keterangan" help="Misalnya nomor PO atau jumlah yang datang.">{(a) => <input {...a} className="fi-input" value={f.keterangan} onChange={isi("keterangan")} />}</FormField>
            </ConfirmDialog>}
        </div>
    );
}

function Sementara({ izin, berubah }: Pick<Bersama, "izin" | "berubah">) {
    const [load, ulang] = useBagian<BarisSementara>("sementara"), [final, setFinal] = useState<BarisSementara | null>(null), [batal, setBatal] = useState<BarisSementara | null>(null), [berkas, setBerkas] = useState<{ kode: string; isi: Berkas[] } | null>(null);
    const boleh = izin.includes(IZIN_PB.sahkan), { tampil, lagi } = useSebagian(load.data ?? [], "");
    const tombol = (s: BarisSementara) => boleh && s.status === "menunggu" ? <span className="fi-btnrow"><Button aria-label={`Hubungkan ${s.kode}`} onClick={() => setFinal(s)}>Hubungkan…</Button><Button variant="tertiary" aria-label={`Batalkan ${s.kode}`} onClick={() => setBatal(s)}>Batalkan…</Button></span> : null;
    return (
        <Section id="sementara" title="Barang sementara" subtitle="Menunggu kode resmi di Accurate">
            <Tunggu load={load} ulang={ulang} label="Barang sementara" />
            {berkas && berkas.isi.length > 0 && <div className="fi-sect-in"><MessageStrip tone="warn" title={`Validasi ulang ${berkas.isi.length} berkas supaya ${berkas.kode} memakai kode resminya.`} onClose={() => setBerkas(null)}>
                {berkas.isi.map((b, i) => <span key={b.id}>{i > 0 && ", "}<Link href={`/principal-order?batch=${encodeURIComponent(b.id)}`}>{b.berkas}</Link></span>)}</MessageStrip></div>}
            {load.data && <ResponsiveTable<BarisSementara> title="Barang sementara" rows={tampil} rowKey={(s) => String(s.id)} empty={{ title: "Belum ada barang sementara" }}
                columns={[{ key: "kode", header: "Kode sementara", cell: (s) => <><b>{s.kode}</b><span className="fi-small" style={{ display: "block" }}>{s.nama}</span></> }, { key: "principal", header: "Principal", secondary: true, cell: (s) => `${s.principal}, kode ${s.kodePrincipal}` },
                    { key: "status", header: "Status", cell: (s) => <><StatusBadge tone={NADA_S[s.status]}>{LABEL_SEMENTARA[s.status]}</StatusBadge>{s.itemNo && <span className="fi-small" style={{ display: "block" }}>{s.itemNo}</span>}</> },
                    ...(boleh ? [{ key: "aksi", header: "Tindakan", cell: tombol }] : [])]}
                mobileItem={(s) => <div><ListItem nama={s.nama} title={s.kode} meta={`${s.principal} · ${s.kodePrincipal}`} badge={<StatusBadge tone={NADA_S[s.status]}>{LABEL_SEMENTARA[s.status]}</StatusBadge>} />{tombol(s) && <div className="px-3">{tombol(s)}</div>}</div>}
                rincian={{ nama: (s) => s.kode, isi: (s) => <KeyValues align="start" items={[["Barcode", s.barcode || "Tidak ada"], ["Satuan dan isi", `${s.satuan || "Belum diisi"}, isi ${s.isiKarton ?? "belum diisi"} per karton`], ["Keterangan", s.keterangan || "Tidak ada"], ["Dibuat", `${s.dibuatNama}, ${waktuWita(s.dibuatPada)}`],
                    ...(s.diputusNama ? [["Diputus", `${s.diputusNama}, ${waktuWita(s.diputusPada)}${s.catatan ? `. ${s.catatan}` : ""}`] as [string, string]] : [])]} /> }} />}
            {lagi}
            {final && <DialogFinal s={final} onTutup={() => setFinal(null)} onSelesai={(b, no) => { setFinal(null); setBerkas({ kode: final.kode, isi: b }); ulang(); berubah(`${final.kode} terhubung ke ${no}.`); }} />}
            {batal && <ConfirmDialog open onClose={() => setBatal(null)} title={`Batalkan ${batal.kode}?`} cancelLabel="Kembali" confirmLabel="Batalkan" tone="negative" reason={{ label: "Alasan", min: CATATAN_MIN }} facts={[["Akibat", "Kode principalnya kembali tampil sebagai kode yang belum dikenal bila masih dipesan"]]} factsAlign="start"
                onConfirm={async (catatan) => { await tindak("sementara_putus", { id: batal.id, keputusan: "batal", catatan }); setBatal(null); ulang(); berubah(`${batal.kode} dibatalkan.`); }} />}
        </Section>
    );
}

function DialogFinal({ s, onTutup, onSelesai }: { s: BarisSementara; onTutup: () => void; onSelesai: (b: Berkas[], no: string) => void }) {
    const [barang, setBarang] = useState<PilihanBarang | null>(null), [satuan, setSatuan] = useState(s.satuan), [isi, setIsi] = useState(s.isiKarton ? String(s.isiKarton).replace(".", ",") : "");
    const kurang = !barang ? "Pilih barangnya dulu" : !satuan.trim() ? "Isi satuannya" : !(angkaIsian(isi) ?? 0) ? "Isi jumlah per karton" : undefined;
    return (
        <ConfirmDialog open onClose={onTutup} title={`Hubungkan ${s.kode} ke barang resmi`} confirmLabel="Hubungkan" confirmDisabled={kurang} factsAlign="start"
            facts={[["Nama sementara", s.nama], ["Kode principal", `${s.kodePrincipal} (${s.principal})`], ["Akibat", "Kode principal ini langsung menunjuk barang yang dipilih. Fakturnya tetap melalui pemeriksaan biasa"]]}
            onConfirm={async () => { const h = await tindak("sementara_putus", { id: s.id, keputusan: "final", itemNo: barang!.no, satuan, isiKarton: angkaIsian(isi), catatan: "" }); onSelesai(h.berkas as Berkas[], barang!.no); }}>
            <PilihBarang nilai={barang} onUbah={setBarang} />
            <FormField label="Satuan di berkas principal" required>{(a) => <input {...a} className="fi-input" value={satuan} onChange={(e) => setSatuan(e.target.value)} />}</FormField>
            <FormField label="Isi per karton" required>{(a) => <input {...a} inputMode="decimal" className="fi-input" value={isi} onChange={(e) => setIsi(e.target.value)} />}</FormField>
        </ConfirmDialog>
    );
}
