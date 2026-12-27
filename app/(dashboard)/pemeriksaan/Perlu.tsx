/*
 * Tujuan: Pemeriksaan, bagian Perlu diperiksa (owner Q588, Q599-Q613): hasil tiap pemeriksaan otomatis beserta alasan muncul, penjelasan yang wajar, dan cara memastikannya; diputus orang, atau dijadikan temuan.
 * Caller: ./Pemeriksaan. Dependensi: GET /api/pemeriksaan?bagian=uji|hasil, POST putus, ./FormTemuan, ./bersama. Main Functions: Perlu (default), Daftar, Hasil. Side Effects: HTTP.
 */
"use client";

import Link from "next/link";
import { useState } from "react";
import { DialogIsian, POLOS } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import { Baris, IsianPanjang, angka, uang } from "@/app/(dashboard)/tutup-buku/bersama";
import { Button, EmptyState, KeyValues, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { PUTUSAN, UJI, batasUji, type KunciUji, type Putusan } from "@/lib/periksa/aturan";
import type { BarisHasil, BarisTemuan, RingkasUji, daftarHasil, isiUji } from "@/lib/periksa/lihat";
import { tanggalWita, waktuWita } from "@/lib/tampil";
import FormTemuan from "./FormTemuan";
import { tindak, usePeriksa, type Dasar, type Hak } from "./bersama";

export default function Perlu({ uji, ...x }: Dasar & { uji: string }) { return Object.hasOwn(UJI, uji) ? <Hasil key={uji} uji={uji as KunciUji} {...x} /> : <Daftar {...x} />; }
function Daftar({ buka }: Dasar) {
    const [load, ulang] = usePeriksa<Awaited<ReturnType<typeof isiUji>> & { hak: Hak }>({ bagian: "uji" }), d = load.data, [semua, setSemua] = useState(false);
    if (!d) return <Tunggu load={load} ulang={ulang} label="Pemeriksaan" />;
    const ada = d.uji.filter((u) => u.belum && !u.mati).sort((a, b) => b.belum - a.belum), lain = d.uji.filter((u) => !u.belum || u.mati), diam = lain.filter((u) => !u.mati && !u.dibaca).length, total = ada.reduce((s, u) => s + u.belum, 0), ke = (u: RingkasUji) => buka({ bagian: "perlu", uji: u.uji });
    const keadaan = (u: RingkasUji) => (u.mati ? <StatusBadge tone="neu">Dimatikan</StatusBadge> : !u.dibaca ? <StatusBadge tone="warn">Belum berjalan</StatusBadge> : u.jumlah ? <StatusBadge tone="info">Semua sudah diputus</StatusBadge> : <StatusBadge tone="pos">Tidak ada</StatusBadge>);
    return (
        <div className="grid gap-4">
            <Tunggu load={load} ulang={ulang} label="Pemeriksaan" />
            {(diam > 0 || d.jurnalKurang > 0) && <MessageStrip tone="info" title="Daftarnya belum lengkap">{[diam > 0 && `${angka(diam)} pemeriksaan belum berjalan karena datanya belum terbaca.`, d.jurnalKurang > 0 && `Jurnal ${angka(d.jurnalKurang)} hari belum terbaca dari Accurate.`].filter(Boolean).join(" ")} Dilanjutkan sendiri di belakang layar.</MessageStrip>}
            <Section title="Menunggu keputusan" subtitle={total ? `${angka(total)} hal dari ${angka(ada.length)} pemeriksaan` : undefined}>
                {!ada.length ? <EmptyState title={diam ? "Belum ada yang menunggu keputusan" : "Tidak ada yang menunggu keputusan"} message="Pemeriksaan berjalan sendiri tiap hari sesudah data Accurate dibaca." /> : <>
                    <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>Yang ditulis adalah nilai transaksinya, bukan kerugian.</p>
                    <ResponsiveTable title="Menunggu keputusan" count={ada.length} rows={ada} rowKey={(u) => u.uji} empty={{ title: "Belum ada" }}
                        columns={[{ key: "nama", header: "Pemeriksaan", cell: (u) => <>{u.nama}<br /><span className="fi-small fi-muted">{u.bagian}</span></> }, { key: "belum", header: "Belum diputus", align: "end", cell: (u) => <b>{angka(u.belum)}</b> }, { key: "nilai", header: "Nilai transaksi", align: "end", cell: (u) => (u.nilai ? uang(u.nilai) : "-") }, { key: "tertua", header: "Paling lama sejak", secondary: true, cell: (u) => (u.tertua ? tanggalWita(u.tertua) : "-") }, { key: "aksi", header: "Tindakan", cell: (u) => <Button variant="tertiary" aria-label={`Periksa ${u.nama}`} onClick={() => ke(u)}>Periksa</Button> }]}
                        mobileItem={(u) => <ListItem nama={u.nama} amount={angka(u.belum)} title={`${u.bagian}${u.nilai ? `, ${uang(u.nilai)}` : ""}`} meta={u.tertua ? `Paling lama sejak ${tanggalWita(u.tertua)}` : undefined} onClick={() => ke(u)} />} /></>}
            </Section>
            {lain.length > 0 && <Section title="Pemeriksaan lain" subtitle={`${angka(lain.length)} pemeriksaan tidak punya yang menunggu`} actions={<Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Sembunyikan" : "Tampilkan"}</Button>}>
                {semua && <ResponsiveTable title="Pemeriksaan lain" count={lain.length} rows={lain} rowKey={(u) => u.uji} empty={{ title: "Belum ada" }}
                    columns={[{ key: "nama", header: "Pemeriksaan", cell: (u) => <>{u.nama}<br /><span className="fi-small fi-muted">{u.bagian}</span></> }, { key: "keadaan", header: "Hasil", cell: keadaan }, { key: "dibaca", header: "Terakhir berjalan", secondary: true, cell: (u) => (u.dibaca ? waktuWita(u.dibaca) : "-") }, { key: "aksi", header: "Tindakan", cell: (u) => <Button variant="tertiary" aria-label={`Lihat ${u.nama}`} onClick={() => ke(u)}>Lihat</Button> }]}
                    mobileItem={(u) => <ListItem nama={u.nama} title={u.bagian} meta={u.dibaca ? `Terakhir berjalan ${waktuWita(u.dibaca)}` : undefined} badge={keadaan(u)} onClick={() => ke(u)} />} />}
            </Section>}
        </div>
    );
}
type Dialog = { jenis: "putus" | "temuan"; r: BarisHasil };
function Hasil({ uji, buka, kabar, jaga }: Dasar & { uji: KunciUji }) {
    const [load, ulang] = usePeriksa<NonNullable<Awaited<ReturnType<typeof daftarHasil>>> & { hak: Hak }>({ bagian: "hasil", uji }), d = load.data, [semua, setSemua] = useState(false), [di, setDi] = useState<Dialog | null>(null), rows = (d?.rows ?? []).filter((r) => semua || !r.putusan), { tampil, lagi } = useSebagian(rows, `${uji}|${semua}`), kembali = <Button onClick={() => buka({ bagian: "perlu" })}>Kembali ke semua pemeriksaan</Button>;
    if (!d) return <div className="grid gap-4"><span className="fi-btnrow">{kembali}</span><Tunggu load={load} ulang={ulang} label="Hasil pemeriksaan" /></div>;
    const u = UJI[uji], belum = d.rows.filter((r) => !r.putusan).length, sudah = d.rows.length - belum, selesai = (t: string) => { setDi(null); ulang(); kabar(t); };
    return (
        <div className="grid gap-4">
            <span className="fi-btnrow">{kembali}</span>
            <Tunggu load={load} ulang={ulang} label="Hasil pemeriksaan" />
            <Section title={u.nama} subtitle={u.bagian}><div className="fi-sect-in"><KeyValues align="start" items={[["Kenapa muncul", u.kenapa], ["Bisa saja wajar", u.sah], ["Cara memastikan", u.cara], ...(batasUji(uji) ? [[batasUji(uji)!.nama, batasUji(uji)!.uang ? uang(d.batas) : angka(d.batas ?? 0)] as [string, string]] : [])]} /></div></Section>
            <Section title={belum ? `${angka(belum)} belum diputus` : d.rows.length ? "Semuanya sudah diputus" : "Hasil"} subtitle={d.rows.length >= 500 ? "500 yang bernilai paling besar ditampilkan" : undefined} actions={sudah > 0 ? <Button variant="tertiary" onClick={() => setSemua(!semua)}>{semua ? "Sembunyikan yang sudah" : `Tampilkan ${angka(sudah)} yang sudah`}</Button> : undefined}>
                {!rows.length ? <EmptyState title={d.rows.length ? "Tidak ada yang menunggu keputusan" : d.mati ? "Pemeriksaan ini dimatikan" : d.dibaca ? "Tidak ada hasil" : "Belum berjalan"} message={d.rows.length ? undefined : d.mati ? "Bisa dinyalakan lagi di bagian Batas." : d.dibaca ? `Pemeriksaan terakhir, ${waktuWita(d.dibaca)}, tidak menemukan yang seperti ini.` : "Datanya belum terbaca. Hasilnya muncul sendiri sesudah itu."} /> : <ul style={POLOS}>{tampil.map((r) => (
                    <Baris key={r.kunci} judul={r.judul} ket={`${tanggalWita(r.tanggal)}${r.nilai !== null ? `, ${uang(r.nilai)}` : ""}. Terlihat sejak ${tanggalWita(r.pertama)}`} lencana={r.putusan ? <StatusBadge tone={r.putusan.hasil === "temuan" ? "warn" : "pos"}>{PUTUSAN[r.putusan.hasil]}</StatusBadge> : r.berubah ? <StatusBadge tone="warn">Berubah sesudah diputus</StatusBadge> : undefined}>
                        <p style={{ margin: 0, overflowWrap: "anywhere" }}>{r.rincian}</p>
                        {r.putusan && <p className="fi-small fi-muted" style={{ margin: 0 }}>{r.putusan.oleh}, {waktuWita(r.putusan.pada)}{r.putusan.alasan && `: ${r.putusan.alasan}`}</p>}
                        <span className="fi-btnrow">
                            {d.hak.catat && !r.putusan && <><Button onClick={() => setDi({ jenis: "putus", r })}>Putuskan</Button><Button variant="tertiary" onClick={() => setDi({ jenis: "temuan", r })}>Jadikan temuan</Button></>}
                            {r.putusan?.temuanId && <Button onClick={() => buka({ bagian: "temuan", id: r.putusan!.temuanId! })}>Buka temuannya</Button>}
                            {r.tautan && <Link className="fi-btn fi-btn--tertiary" href={r.tautan}>Buka datanya</Link>}
                        </span>
                    </Baris>))}</ul>}
                {lagi}
            </Section>
            {di?.jenis === "putus" && <DialogPutus uji={uji} r={di.r} jaga={jaga} onTutup={() => setDi(null)} onJadi={() => selesai("Keputusan tersimpan.")} />}
            {di?.jenis === "temuan" && <FormTemuan jaga={jaga} awal={{ judul: di.r.judul, uraian: di.r.rincian, bagian: u.bagian, transaksi: di.r.nilai }} tambahan={{ asal: { uji, kunci: di.r.kunci, sidik: di.r.sidik } }} onTutup={() => setDi(null)} onJadi={(n) => selesai(`Temuan ${n} dibuat.`)} />}
        </div>
    );
}
function DialogPutus({ uji, r, jaga, onTutup, onJadi }: { uji: KunciUji; r: BarisHasil; jaga: Dasar["jaga"]; onTutup: () => void; onJadi: () => void }) {
    const [f, setF] = useState({ hasil: "" as Putusan | "", alasan: "", temuanId: "" }), [id] = useState(() => crypto.randomUUID()), [load, ulang] = usePeriksa<{ rows: BarisTemuan[] }>({ bagian: "temuan" }), terbuka = load.data?.rows ?? [];
    return (
        <DialogIsian jaga={jaga} terisi={Boolean(f.hasil || f.alasan)} open onClose={onTutup} title="Apa hasil pemeriksaannya?" description={r.judul} confirmLabel="Simpan keputusan" confirmDisabled={!f.hasil ? "Pilih hasilnya" : f.hasil === "temuan" && !f.temuanId ? "Pilih temuannya" : !f.alasan.trim() ? "Tulis dasar keputusannya" : undefined}
            onConfirm={async () => { await tindak("putus", { id, uji, kunci: r.kunci, sidik: r.sidik, ...f, temuanId: f.hasil === "temuan" ? f.temuanId : null }); onJadi(); }}>
            <FormField label="Hasil" required>{(a) => <select {...a} className="fi-input" value={f.hasil} onChange={(e) => setF({ ...f, hasil: e.target.value as Putusan })}><option value="">Pilih hasil</option>{Object.entries(PUTUSAN).map(([k, n]) => <option key={k} value={k}>{k === "temuan" ? "Bagian dari temuan yang sudah ada" : n}</option>)}</select>}</FormField>
            {f.hasil === "temuan" && (load.data && !terbuka.length ? <p className="fi-muted" style={{ margin: 0 }}>Belum ada temuan yang berjalan. Pakai tombol Jadikan temuan.</p> : load.data ? <FormField label="Temuan" required>{(a) => <select {...a} className="fi-input" value={f.temuanId} onChange={(e) => setF({ ...f, temuanId: e.target.value })}><option value="">Pilih temuan</option>{terbuka.map((t) => <option key={t.id} value={t.id}>{t.nomor} {t.judul}</option>)}</select>}</FormField> : <Tunggu load={load} ulang={ulang} label="Temuan" />)}
            <IsianPanjang label="Dasar keputusannya" required help="Sebutkan bukti yang dilihat. Bila datanya berubah lagi, hal ini muncul kembali." baris={3} nilai={f.alasan} onUbah={(alasan) => setF({ ...f, alasan })} />
        </DialogIsian>
    );
}
