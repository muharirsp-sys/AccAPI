/*
 * Tujuan: Pekerjaan gudang saat kendaraan kembali (Q183, Q187-Q189, Q1075): melengkapi jumlah diterima yang belum terbaca, menghitung barang yang kembali, dan menerima nota asli.
 * Caller: ./Rincian (dipasang ulang tiap data berubah). Dependensi: POST terima_gudang|isi_terima /api/pengiriman, components/fiori. Main Functions: Gudang. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { Button, MessageStrip, Section } from "@/components/fiori/core";
import { angkaIsian, keIsian } from "@/app/(dashboard)/pusat-barang/bersama";
import { ALASAN_TOLAK, LABEL_NOTA, kembaliBarang, type NotaAsli } from "@/lib/pengiriman/aturan";
import type { NotaRinci, PerjalananRinci } from "@/lib/pengiriman/db";
import { angka, tindakKirim } from "../bersama";

export function Gudang({ p, boleh, atur, onJadi }: { p: PerjalananRinci; boleh: boolean; atur: boolean; onJadi: (teks: string) => void }) {
    const kosong = p.nota.filter((n) => n.hasil === "sebagian" && n.barang.some((b) => b.diterima === null));
    const barang = p.nota.flatMap((n) => n.barang.filter((b) => kembaliBarang(b)).map((b) => ({ n, b, k: `${n.id}|${b.baris}`, harus: kembaliBarang(b)! }))), nota = p.nota.filter((n) => n.nota !== "kembali" && n.nota !== "incaso");
    return (
        <>
            {atur && kosong.map((n) => <Lengkapi key={n.id} n={n} onJadi={onJadi} />)}
            {barang.length > 0 && <Hitung id={p.id} rows={barang} boleh={boleh} onJadi={onJadi} />}
            {nota.length > 0 && <Nota id={p.id} rows={nota} boleh={boleh} onJadi={onJadi} />}
        </>
    );
}

/** Tombol simpan dengan galat di dekatnya; isian tidak dikosongkan bila gagal. */
function Simpan({ label, salah, laku }: { label: string; salah?: string; laku: () => Promise<void> }) {
    const [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState("");
    return <>{galat && <MessageStrip tone="neg" title="Belum tersimpan.">{galat}</MessageStrip>}<span className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={Boolean(salah)} disabledReason={salah} onClick={() => { setSibuk(true); setGalat(""); laku().catch((e: Error) => { setGalat(e.message); setSibuk(false); }); }}>{label}</Button></span></>;
}
const BARIS = { borderTop: "1px solid var(--line)", padding: "10px 0" }, DAFTAR = { listStyle: "none", margin: 0, padding: 0 };

function Hitung({ id, rows, boleh, onJadi }: { id: number; rows: { n: NotaRinci; b: NotaRinci["barang"][number]; k: string; harus: number }[]; boleh: boolean; onJadi: (t: string) => void }) {
    const [x, setX] = useState<Record<string, string>>({}), nilai = (r: typeof rows[number]) => x[r.k] ?? (r.b.fisik === null ? "" : keIsian(r.b.fisik)), berubah = rows.filter((r) => x[r.k] !== undefined && x[r.k].trim() !== "" && angkaIsian(x[r.k]) !== r.b.fisik), rusak = berubah.some((r) => !((angkaIsian(x[r.k]) ?? -1) >= 0));
    return (
        <Section id="hitung" title="Hitung barang yang kembali" subtitle={`${rows.filter((r) => r.b.fisik === null).length} dari ${rows.length} belum dihitung`}>
            <div className="fi-sect-in">
                <ul aria-label="Barang yang seharusnya kembali" style={DAFTAR}>{rows.map((r) => { const f = angkaIsian(nilai(r)), beda = f !== null && Math.abs(f - r.harus) > 0.0001; return (
                    <li key={r.k} className="flex flex-wrap items-center justify-between gap-2" style={BARIS}>
                        <div className="min-w-0" style={{ flex: "1 1 16rem" }}><b style={{ overflowWrap: "anywhere" }}>{r.b.nama}</b><span className="fi-codes">{r.b.kode}, {r.n.nomor}, {r.n.toko}</span></div>
                        <span className="fi-btnrow"><span className="fi-small">Seharusnya {angka(r.harus)} {r.b.satuan}, dihitung</span><input className="fi-input fi-tnum" style={{ width: 96 }} inputMode="decimal" disabled={!boleh} aria-label={`Dihitung ${r.b.nama} ${r.n.nomor}`} value={nilai(r)} onChange={(e) => setX({ ...x, [r.k]: e.target.value })} />
                            {beda && <span className="fi-small" role="status">{f! > r.harus ? "Lebih" : "Kurang"} {angka(Math.abs(f! - r.harus))}</span>}</span>
                    </li>); })}</ul>
                {boleh ? <Simpan label="Simpan hitungan" salah={rusak ? "Jumlah harus angka 0 atau lebih" : berubah.length ? undefined : "Isi jumlah yang dihitung"} laku={async () => { await tindakKirim("terima_gudang", { id, fisik: berubah.map((r) => ({ notaId: r.n.id, baris: r.b.baris, fisik: angkaIsian(x[r.k]) })) }); onJadi(`${berubah.length} hitungan barang tersimpan.`); }} />
                    : <p className="fi-small fi-muted" style={{ margin: 0 }}>Barang dihitung petugas gudang.</p>}
            </div>
        </Section>
    );
}

const PILIHAN: NotaAsli[] = ["kembali", "ditahan_toko", "hilang"];
function Nota({ id, rows, boleh, onJadi }: { id: number; rows: NotaRinci[]; boleh: boolean; onJadi: (t: string) => void }) {
    const [x, setX] = useState<Record<number, { status: string; catatan: string }>>({}), isi = rows.map((n) => ({ n, ...(x[n.id] ?? { status: "", catatan: "" }) })), berubah = isi.filter((r) => r.status !== "");
    const kurang = berubah.find((r) => r.status !== "kembali" && r.catatan.trim().length < 5);
    return (
        <Section id="nota-asli" title="Terima nota asli" subtitle={`${rows.length} belum di gudang`} actions={boleh ? <Button onClick={() => setX({ ...x, ...Object.fromEntries(rows.filter((n) => n.nota === "dibawa").map((n) => [n.id, { status: "kembali", catatan: "" }])) })}>Tandai semua kembali</Button> : undefined}>
            <div className="fi-sect-in">
                <ul aria-label="Nota asli yang belum kembali" style={DAFTAR}>{isi.map(({ n, status, catatan }) => (
                    <li key={n.id} className="flex flex-wrap items-center justify-between gap-2" style={BARIS}>
                        <div className="min-w-0" style={{ flex: "1 1 16rem" }}><b>{n.nomor}</b><span className="fi-codes">{n.toko}, {LABEL_NOTA[n.nota].toLowerCase()}{n.notaCatatan ? `: ${n.notaCatatan}` : ""}</span></div>
                        {boleh && <span className="fi-btnrow"><select className="fi-input" style={{ width: "auto" }} aria-label={`Keadaan nota ${n.nomor}`} value={status} onChange={(e) => setX({ ...x, [n.id]: { status: e.target.value, catatan } })}><option value="">Belum diterima</option>{PILIHAN.filter((s) => s !== n.nota).map((s) => <option key={s} value={s}>{s === "kembali" ? "Sudah kembali" : LABEL_NOTA[s]}</option>)}</select>
                            {status !== "" && status !== "kembali" && <input className="fi-input" style={{ width: 220 }} maxLength={300} placeholder="Keterangan" aria-label={`Keterangan nota ${n.nomor}`} value={catatan} onChange={(e) => setX({ ...x, [n.id]: { status, catatan: e.target.value } })} />}</span>}
                    </li>))}</ul>
                {boleh ? <Simpan label={berubah.length ? `Simpan ${berubah.length} nota` : "Simpan nota"} salah={!berubah.length ? "Pilih keadaan notanya dulu" : kurang ? `Tulis keterangan ${kurang.n.nomor} (minimal 5 huruf)` : undefined} laku={async () => { await tindakKirim("terima_gudang", { id, nota: berubah.map((r) => ({ id: r.n.id, status: r.status, catatan: r.catatan })) }); onJadi(`Keadaan ${berubah.length} nota asli tersimpan.`); }} />
                    : <p className="fi-small fi-muted" style={{ margin: 0 }}>Nota asli diterima petugas gudang.</p>}
            </div>
        </Section>
    );
}

/** Driver melapor sebagian saat rincian fakturnya belum terbaca: petugas mengisi jumlahnya dari catatan driver. */
function Lengkapi({ n, onJadi }: { n: NotaRinci; onJadi: (t: string) => void }) {
    const [x, setX] = useState<Record<number, { terima: string; alasan: string }>>({}), isi = n.barang.map((b) => { const v = x[b.baris] ?? { terima: keIsian(b.dikirim), alasan: "" }; return { b, ...v, a: angkaIsian(v.terima) }; }), kurang = isi.filter((r) => r.a !== null && r.a < r.b.dikirim);
    const salah = isi.some((r) => r.a === null || r.a < 0 || r.a > r.b.dikirim) ? "Jumlah diterima harus 0 sampai jumlah yang dikirim" : !kurang.length ? "Isi barang yang tidak diterima penuh" : kurang.some((r) => !r.alasan) ? "Pilih alasan tiap barang yang kurang" : undefined;
    return (
        <Section id={`lengkapi-${n.id}`} title={`Lengkapi jumlah diterima ${n.nomor}`} subtitle={n.toko}>
            <div className="fi-sect-in">
                {n.catatan && <MessageStrip tone="info" title="Catatan driver.">{n.catatan}</MessageStrip>}
                <ul aria-label={`Barang ${n.nomor}`} style={DAFTAR}>{isi.map(({ b, terima, alasan, a }) => (
                    <li key={b.baris} className="flex flex-wrap items-center justify-between gap-2" style={BARIS}>
                        <b style={{ flex: "1 1 16rem", overflowWrap: "anywhere" }}>{b.nama}</b>
                        <span className="fi-btnrow"><span className="fi-small">Dikirim {angka(b.dikirim)} {b.satuan}, diterima</span><input className="fi-input fi-tnum" style={{ width: 96 }} inputMode="decimal" aria-label={`Diterima ${b.nama}`} value={terima} onChange={(e) => setX({ ...x, [b.baris]: { terima: e.target.value, alasan } })} />
                            {a !== null && a < b.dikirim && <select className="fi-input" style={{ width: "auto" }} aria-label={`Alasan ${b.nama}`} value={alasan} onChange={(e) => setX({ ...x, [b.baris]: { terima, alasan: e.target.value } })}><option value="">Pilih alasan</option>{Object.entries(ALASAN_TOLAK).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</span>
                    </li>))}</ul>
                <Simpan label="Simpan jumlah" salah={salah} laku={async () => { await tindakKirim("isi_terima", { id: n.id, barang: isi.map((r) => ({ baris: r.b.baris, diterima: r.a, alasan: r.a! < r.b.dikirim ? r.alasan : null })) }); onJadi(`Jumlah diterima ${n.nomor} dilengkapi.`); }} />
            </div>
        </Section>
    );
}
