/*
 * Tujuan: Dana Marketing, bagian Sumber tiap dokumen (owner Q242, Q243): pengajuan OFF Program berbeban DM, kwitansi promo toko, dan penggantian principal dari Accurate, beserta sumber dana yang dipotong atau ditambahnya.
 * Caller: ./DanaMarketing. Dependensi: GET /api/dana?bagian=dokumen, POST pilih_sumber. Main Functions: Dokumen (default), Pilih. Side Effects: HTTP.
 */
"use client";

import { useState } from "react";
import { DialogIsian } from "@/app/(dashboard)/gudang/bersama";
import { Tunggu } from "@/app/(dashboard)/pusat-barang/bersama";
import { Button, EmptyState, ListItem, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField } from "@/components/fiori/interactive";
import { MASA } from "@/lib/dana/aturan";
import type { BarisDokumen, BarisSumber } from "@/lib/dana/lihat";
import { rupiah } from "@/lib/laporan-harian/ui";
import { tanggalWita } from "@/lib/tampil";
import { PilihKode, angka, tindak, useDana, type Dasar } from "./bersama";

type Jenis = BarisDokumen["jenis"];
/** Nama dan artinya di layar; kuncinya sama dengan JENIS_DOKUMEN di lib/dana/lihat. */
const JENIS: Record<Jenis, { nama: string; ket: string }> = {
    off: { nama: "Pengajuan OFF Program", ket: "Item berbeban DM. Dicadangkan sesudah disetujui OM, terpakai sesudah dibayar Finance." },
    toko: { nama: "Kwitansi promo toko", ket: "Potongan promo saat toko membayar, dari Accurate. Pilih sumbernya hanya bila dibiayai Dana Marketing, bukan ditagih ke principal." },
    beli: { nama: "Diganti principal", ket: "Potongan saat kita membayar principal, dari Accurate. Pilih sumbernya hanya bila memang menambah Dana Marketing." },
};
export default function Dokumen({ d, hak, principal, kabar, jaga, buka }: Dasar) {
    const [jenis, setJenis] = useState<Jenis>("off"), [belum, setBelum] = useState(true), [load, ulang] = useDana<{ rows: BarisDokumen[]; jumlah: number; nilai: number }>({ bagian: "dokumen", jenis, principal, belum: belum ? "1" : "0" }), h = load.data, [pilih, setPilih] = useState<BarisDokumen | null>(null);
    const nama = new Map(d.principal.map((p) => [p.code, p.nama])), aksi = (x: BarisDokumen) => (!x.sudahDi && (hak.setuju || (hak.catat && !x.terkunci)) ? <Button variant={x.kaitan ? "tertiary" : "secondary"} aria-label={`${x.kaitan ? "Ganti" : "Pilih"} sumber dana ${x.nomor}`} onClick={() => setPilih(x)}>{x.kaitan ? "Ganti" : "Pilih sumber"}</Button> : null);
    const Milik = ({ x }: { x: BarisDokumen }) => (x.sudahDi ? <span className="fi-small">Sudah dihitung di {x.sudahDi}</span> : !x.kaitan ? <StatusBadge tone={jenis === "off" ? "warn" : "neu"}>Belum dipilih</StatusBadge> : <span className="grid gap-1" style={{ justifyItems: "start" }}>{x.kaitan.nama}{x.kaitan.kurang > 0 && !x.kaitan.izin && <StatusBadge tone="neg">Kurang {rupiah(x.kaitan.kurang)}</StatusBadge>}{x.kaitan.abai && <span className="fi-small fi-muted">Tidak dihitung. {x.kaitan.abai}</span>}{x.terkunci && hak.catat && !hak.setuju && <span className="fi-small fi-muted">Sudah dibayar, hanya penyetuju yang bisa menggantinya</span>}</span>);
    const ket = (x: BarisDokumen) => [nama.get(x.principal) ?? (x.principal || "Principalnya belum dikenali"), x.pihak, x.ket].filter(Boolean).join(". ");
    return (
        <div className="grid gap-4">
            <Section title="Sumber dana tiap dokumen" subtitle={JENIS[jenis].ket}>
                <div className="fi-sect-in flex-wrap items-end" style={{ display: "flex" }}>
                    <div className="fi-segs" role="group" aria-label="Jenis dokumen" style={{ flexWrap: "wrap" }}>{(Object.keys(JENIS) as Jenis[]).map((j) => <button key={j} type="button" aria-pressed={jenis === j} onClick={() => setJenis(j)}>{JENIS[j].nama}</button>)}</div>
                    <div style={{ flex: "1 1 200px", maxWidth: 320 }}><PilihKode daftar={d.principal} nilai={principal} semua="Semua principal" onUbah={(v) => buka("dokumen", { principal: v })} /></div>
                    <label className="fi-check"><input type="checkbox" checked={belum} onChange={(e) => setBelum(e.target.checked)} /> Hanya yang belum dipilih</label>
                </div>
                {!h ? <Tunggu load={load} ulang={ulang} label="Dokumen" /> : <>
                    <ResponsiveTable title={JENIS[jenis].nama} count={h.jumlah} rows={h.rows} rowKey={(x) => x.rujukan} status={load.status} error={load.error} onRetry={ulang}
                        columns={[{ key: "t", header: "Tanggal", cell: (x) => tanggalWita(x.tanggal) }, { key: "n", header: "Dokumen", cell: (x) => <><b>{x.nomor}</b><br /><span className="fi-small fi-muted" style={{ overflowWrap: "anywhere" }}>{ket(x)}</span></> }, ...(jenis === "off" ? [{ key: "k", header: "Keadaan", secondary: true, cell: (x: BarisDokumen) => x.keadaan }] : []), { key: "v", header: "Nilai", align: "end", cell: (x) => rupiah(x.nilai) }, { key: "s", header: "Sumber dana", cell: (x) => <Milik x={x} /> }, ...(hak.catat || hak.setuju ? [{ key: "a", header: "Tindakan", cell: aksi }] : [])]}
                        mobileItem={(x) => <div className="grid gap-2"><ListItem nama={x.nomor} amount={rupiah(x.nilai)} title={ket(x)} meta={[tanggalWita(x.tanggal), x.keadaan].filter(Boolean).join(", ")} badge={<Milik x={x} />} />{aksi(x) && <div className="fi-btnrow" style={{ padding: "0 12px 10px" }}>{aksi(x)}</div>}</div>}
                        empty={jenis === "off" ? { title: belum ? "Semua pengajuan sudah punya sumber dana" : "Belum ada pengajuan berbeban DM", message: belum ? undefined : "Pengajuan OFF Program yang bebannya DM tampil di sini sesudah diajukan." } : { title: "Tidak ada dokumen", message: d.klaim.lengkap ? "Tidak ada yang cocok dengan pilihan di atas." : `Accurate baru terbaca ${angka(d.klaim.hari)} dari ${angka(d.klaim.semua)} hari terakhir. Sisanya menyusul sendiri.` }} />
                    {h.jumlah > h.rows.length && <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>{angka(h.rows.length)} terbaru ditampilkan dari {angka(h.jumlah)}, nilai seluruhnya {rupiah(h.nilai)}. Pilih principal untuk mempersempit.</p>}
                </>}
                {d.contoh > 0 && jenis === "off" && <p className="fi-sect-in fi-small fi-muted" style={{ margin: 0 }}>{angka(d.contoh)} pengajuan data contoh tidak dihitung di sini.</p>}
            </Section>
            {pilih && <Pilih x={pilih} sumber={d.sumber.filter((s) => s.aktif && (!pilih.principal || s.principal === pilih.principal))} jaga={jaga} onTutup={() => setPilih(null)} onTambah={() => { setPilih(null); buka("sumber", { principal: pilih.principal }); }} onJadi={(t) => { setPilih(null); ulang(); kabar(t); }} />}
        </div>
    );
}
function Pilih({ x, sumber, jaga, onTutup, onTambah, onJadi }: { x: BarisDokumen; sumber: BarisSumber[]; jaga: Dasar["jaga"]; onTutup: () => void; onTambah: () => void; onJadi: (t: string) => void }) {
    const semula = sumber.find((y) => y.id === x.kaitan?.sumberId)?.id ?? "", [ke, setKe] = useState(semula), s = sumber.find((y) => y.id === ke), tambah = x.jenis === "beli", bulan = x.tanggal.slice(0, 7), luar = s && (s.mulai.slice(0, 7) > bulan || s.berakhir.slice(0, 7) < bulan);
    return (
        <DialogIsian jaga={jaga} terisi={ke !== semula} open onClose={onTutup} title={x.kaitan ? "Ganti sumber dana" : "Pilih sumber dana"} description={<>{x.nomor}, {tanggalWita(x.tanggal)}<br /><b>{rupiah(x.nilai)}</b></>} confirmLabel="Simpan" confirmDisabled={ke === semula ? "Pilih sumber dananya" : undefined}
            facts={s ? [["Bisa dipakai sekarang", rupiah(s.buku.tersedia)], ["Masa pakai", `${tanggalWita(s.mulai)} sampai ${tanggalWita(s.berakhir)}, ${MASA[s.masa].label.toLowerCase()}`], ["Pengaruhnya", x.jenis === "off" && x.keadaan === "Menunggu persetujuan" ? "Memotong dana sesudah disetujui OM" : `${tambah ? "Menambah" : "Memotong"} ${rupiah(x.nilai)}`]] : undefined}
            onConfirm={async () => { await tindak("pilih_sumber", { jenis: x.jenis, rujukan: x.rujukan, kaitanId: x.kaitan?.id ?? null, sumberId: ke || null }); onJadi(ke ? `${x.nomor} memakai ${s!.nama}.` : `${x.nomor} dilepas dari sumber dananya.`); }}>
            {sumber.length === 0 ? <EmptyState title="Principal ini belum punya sumber dana" message="Tambahkan dulu dari surat atau perjanjiannya." action={<Button onClick={onTambah}>Buka Saldo dana</Button>} />
                : <FormField label="Sumber dana" required>{(a) => <select {...a} className="fi-input" value={ke} onChange={(e) => setKe(e.target.value)}><option value="">{x.kaitan ? "Tidak memakai Dana Marketing" : "Pilih sumber dana"}</option>{sumber.map((y) => <option key={y.id} value={y.id}>{y.nama}, tersisa {rupiah(y.buku.tersedia)}</option>)}</select>}</FormField>}
            {luar && <p className="fi-small" role="status" style={{ margin: 0 }}>Bulan dokumennya di luar masa pakai dana ini. Pastikan principal menyetujuinya.</p>}
        </DialogIsian>
    );
}
