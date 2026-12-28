/*
 * Tujuan: Layar Pembelian (owner Q98, Q442-Q467): pekerjaan dan divisi yang barangnya kosong lebih dulu; saran, pesanan, harga, program, PO Accurate, dan aturan dibuka dari sana atau dari tombol bagian.
 * Caller: ./page.tsx. Dependensi: GET /api/pembelian?bagian=ringkas|divisi, ./bersama, tiap bagian. Main Functions: Pembelian (default), Kerja. Side Effects: HTTP, alamat halaman.
 */
"use client";

import { useMemo, useRef, useState } from "react";
import { POLOS, type Jaga } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { EmptyState, ListItem, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { ConfirmDialog, FormField, useUnsavedGuard } from "@/components/fiori/interactive";
import { rupiah } from "@/lib/laporan-harian/ui";
import type { BagianBeli, RingkasDivisi, TugasBeli } from "@/lib/pembelian/saran";
import Atur from "./Atur";
import FormPesanan from "./FormPesanan";
import Harga from "./Harga";
import Pesanan from "./Pesanan";
import PoAccurate from "./PoAccurate";
import Program from "./Program";
import Saran, { SARAN_KOSONG, type IsianSaran } from "./Saran";
import { angka, useBeli, type Dasar, type Draf, type Hak } from "./bersama";

const BAGIAN = { kerja: "Perlu dikerjakan", saran: "Saran beli", pesanan: "Pesanan", harga: "Harga beli", program: "Program dan target", po: "PO di Accurate", aturan: "Aturan beli" } as const satisfies Record<BagianBeli | "kerja", string>;
type Bagian = keyof typeof BAGIAN;
type Ringkas = { tugas: TugasBeli[]; hak: Hak };
const TANPA_HAK: Hak = { catat: false, atur: false, harga: false };
type Buka = { divisi?: string; id?: string };

export default function Pembelian({ bagianAwal, divisiAwal, idAwal }: { bagianAwal: string; divisiAwal: string; idAwal: string }) {
    const [pilih, setPilih] = useState<Bagian>(Object.hasOwn(BAGIAN, bagianAwal) ? bagianAwal as Bagian : "kerja"), [buka, setBuka] = useState<Buka>({ divisi: divisiAwal, id: idAwal }), [draf, setDraf] = useState<Draf | null>(null), [teks, setTeks] = useState("");
    /** Per divisi, dan bertahan selama halaman ini terbuka: berpindah bagian atau divisi, membatalkan formulir, dan menyimpan satu pemasok tidak menghapus jumlah yang sudah diubah. */
    const [saran, setSaran] = useState<Record<string, IsianSaran>>({}), divisi = buka.divisi ?? "";
    useUnsavedGuard(Object.values(saran).some((s) => Object.keys(s.ubah).length > 0));
    const [load, ulang] = useBeli<Ringkas>({ bagian: "ringkas" }), d = load.data, hak = d?.hak ?? TANPA_HAK, boleh = (Object.keys(BAGIAN) as Bagian[]).filter((b) => (b === "harga" || b === "program" ? hak.harga : b === "aturan" ? hak.atur : true)), bagian = boleh.includes(pilih) ? pilih : "kerja";
    const alamat = (b: Bagian, x: Buka) => window.history.replaceState(null, "", `/pembelian?${new URLSearchParams({ bagian: b, ...(b === "saran" && x.divisi && { divisi: x.divisi }), ...(b === "pesanan" && x.id && { id: x.id }) })}`);
    const terisi = useRef(false), [lanjut, setLanjut] = useState<(() => void) | null>(null);
    const jaga = useMemo<Jaga>(() => ({ isian: (x) => { terisi.current = x; }, tanya: (f) => { if (terisi.current) setLanjut(() => f); else f(); } }), []);
    const pindah = (b: Bagian, x: Buka = {}) => jaga.tanya(() => { setPilih(b); setBuka(x); setDraf(null); setTeks(""); alamat(b, x); });
    const dasar: Dasar = { hak, kabar: (t) => { setTeks(t); ulang(); }, jaga }, jadi = (id: string, t: string, barang: string[]) => { setSaran((s) => Object.fromEntries(Object.entries(s).map(([d, x]) => [d, { ...x, ubah: Object.fromEntries(Object.entries(x.ubah).filter(([no]) => !barang.includes(no))) }]))); setDraf(null); setPilih("pesanan"); setBuka({ id }); alamat("pesanan", { id }); dasar.kabar(t); };
    return (
        <div className="fi-page">
            <header className="fi-page-head">
                <nav aria-label="Lokasi halaman"><ol className="fi-crumb"><li><span>Gudang</span></li><li><span aria-current="page">Pembelian</span></li></ol></nav>
                <div className="fi-page-bar"><h1>Pembelian</h1></div>
                <p>Stok, penjualan, LPB, dan harga dari Accurate. Pesanan ke principal dicatat di sini.</p>
                {d && <div className="flex flex-wrap items-end gap-3">
                    <div className="sm:hidden" style={{ flex: "1 1 180px" }}><FormField label="Bagian">{(a) => <select {...a} className="fi-input" value={bagian} onChange={(e) => pindah(e.target.value as Bagian)}>{boleh.map((b) => <option key={b} value={b}>{BAGIAN[b]}</option>)}</select>}</FormField></div>
                    <div className="hidden sm:block"><div className="fi-segs" role="group" aria-label="Bagian">{boleh.map((b) => <button key={b} type="button" aria-pressed={bagian === b} onClick={() => { if (b !== bagian || draf) pindah(b); }}>{BAGIAN[b]}</button>)}</div></div>
                </div>}
            </header>
            {teks && <MessageStrip tone="pos" onClose={() => setTeks("")}>{teks}</MessageStrip>}
            <Tunggu load={load} ulang={ulang} label="Pembelian" />
            {d && (draf ? <FormPesanan {...dasar} awal={draf} onBatal={() => jaga.tanya(() => setDraf(null))} onJadi={jadi} /> : <>
                {bagian === "kerja" && <Kerja tugas={d.tugas} hak={hak} onBuka={pindah} />}
                {bagian === "saran" && <Saran {...dasar} divisi={divisi} isian={saran[divisi] ?? SARAN_KOSONG} onIsian={(f) => setSaran((s) => ({ ...s, [divisi]: { ...(s[divisi] ?? SARAN_KOSONG), ...f(s[divisi] ?? SARAN_KOSONG) } }))} onDivisi={(x) => pindah("saran", { divisi: x })} onPesan={setDraf} />}
                {bagian === "pesanan" && <Pesanan {...dasar} id={buka.id ?? ""} onBuka={(id) => { setBuka({ id }); alamat("pesanan", { id }); }} onBaru={() => setDraf({ divisi: "", pemasok: "", baris: [] })} />}
                {bagian === "harga" && <Harga />}
                {bagian === "program" && <Program {...dasar} />}
                {bagian === "po" && <PoAccurate />}
                {bagian === "aturan" && <Atur {...dasar} />}
            </>)}
            {/* Selalu terpasang: saat ditutup, fokus kembali ke isian yang ditinggalkan. */}
            <ConfirmDialog open={lanjut !== null} onClose={() => setLanjut(null)} title="Tinggalkan isian ini?" description="Yang sudah diisi belum disimpan dan akan hilang." confirmLabel="Tinggalkan" cancelLabel="Lanjut mengisi" tone="negative" onConfirm={() => { setLanjut(null); lanjut?.(); }} />
        </div>
    );
}

function Kerja({ tugas, hak, onBuka }: { tugas: TugasBeli[]; hak: Hak; onBuka: (b: Bagian, x?: Buka) => void }) {
    const [load, ulang] = useBeli<{ rows: RingkasDivisi[] }>({ bagian: "divisi" }), d = load.data;
    return (
        <div className="grid gap-4">
            {tugas.length > 0 && <Section title="Perlu dikerjakan"><ul style={POLOS}>{tugas.map((t) => <li key={t.kunci}><ListItem nama={t.judul} title={t.ket} amount={<StatusBadge tone={t.mendesak ? "neg" : "warn"}>{t.jumlah}</StatusBadge>} onClick={() => onBuka(t.bagian)} /></li>)}</ul></Section>}
            <Section title="Barang yang perlu dibeli" subtitle="Per divisi, yang paling banyak kosong lebih dulu">
                {!d ? <Tunggu load={load} ulang={ulang} label="Ringkasan divisi" /> : d.rows.length === 0 ? <EmptyState title="Tidak ada divisi yang perlu membeli" message="Stok semua barang yang terjual masih cukup untuk masa kebutuhannya." />
                    : <ResponsiveTable title="Divisi" count={d.rows.length} rows={d.rows} rowKey={(r) => r.divisi} status={load.status} error={load.error} onRetry={ulang}
                        columns={[{ key: "divisi", header: "Divisi", cell: (r) => <button type="button" className="fi-link" onClick={() => onBuka("saran", { divisi: r.divisi })}>{r.divisi}</button> },
                            { key: "kosong", header: "Stok kosong", align: "end", cell: (r) => (r.kosong ? <StatusBadge tone="neg">{r.kosong}</StatusBadge> : "0") }, { key: "hampir", header: "Habis dalam 7 hari", align: "end", cell: (r) => r.hampir }, { key: "beli", header: "Perlu dibeli", align: "end", cell: (r) => r.beli },
                            ...(hak.harga ? [{ key: "nilai", header: "Perkiraan nilai", align: "end" as const, cell: (r: RingkasDivisi) => rupiah(r.nilai ?? 0) }] : [])]}
                        mobileItem={(r) => <ListItem nama={r.divisi} title={`${angka(r.beli)} barang perlu dibeli${r.nilai ? `, sekitar ${rupiah(r.nilai)}` : ""}`} meta={r.hampir ? `${r.hampir} habis dalam 7 hari` : undefined} badge={r.kosong ? <StatusBadge tone="neg">{`${r.kosong} kosong`}</StatusBadge> : undefined} onClick={() => onBuka("saran", { divisi: r.divisi })} />}
                        empty={{ title: "Tidak ada divisi yang perlu membeli" }} />}
            </Section>
        </div>
    );
}
