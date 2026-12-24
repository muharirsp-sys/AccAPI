/*
 * Tujuan: Memilih faktur yang dimuat (Q174, Q184): faktur satu tanggal disaring menurut area, divisi, dan nama; atau nota gagal kirim yang dijadwalkan ulang.
 * Caller: ./Rincian. Dependensi: GET ?faktur=, POST muat /api/pengiriman, components/fiori. Main Functions: MuatFaktur. Side Effects: HTTP.
 */
"use client";

import { useCallback, useState } from "react";
import { Button, MessageStrip, ResponsiveTable, Section, StatusBadge } from "@/components/fiori/core";
import { FormField, useLoad } from "@/components/fiori/interactive";
import { Tunggu, useSebagian } from "@/app/(dashboard)/pusat-barang/bersama";
import type { FakturKirim } from "@/lib/pengiriman/db";
import { tanggalPendek } from "@/lib/rekapan-nota/ui";
import { angka, bacaKirim, BarisPonsel, rp, tindakKirim } from "../bersama";

const TANPA_AREA = "Tanpa area", areaDari = (f: FakturKirim) => f.area || TANPA_AREA;
/** Hari sebelum tanggal kirim; Senin mengambil Sabtu. */
const sebelum = (ymd: string) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() === 1 ? 2 : 1)); return d.toISOString().slice(0, 10); };
const hitung = (rows: readonly FakturKirim[], kunci: (f: FakturKirim) => string) => [...rows.reduce((m, f) => m.set(kunci(f), (m.get(kunci(f)) ?? 0) + 1), new Map<string, number>())].sort(([a], [b]) => a.localeCompare(b));

export function MuatFaktur({ perjalananId, tanggalKirim, onTutup, onJadi }: { perjalananId: number; tanggalKirim: string; onTutup: () => void; onJadi: (faktur: number, srb: number) => void }) {
    const [tanggal, setTanggal] = useState(sebelum(tanggalKirim)), [gagal, setGagal] = useState(false), [area, setArea] = useState(""), [divisi, setDivisi] = useState(""), [cari, setCari] = useState(""), [pilih, setPilih] = useState<Map<number, FakturKirim>>(new Map()), [sibuk, setSibuk] = useState(false), [galat, setGalat] = useState("");
    const kunci = gagal ? "ulang" : tanggal, [load, ulang] = useLoad(useCallback(() => bacaKirim<{ faktur: FakturKirim[] }>(`?faktur=${kunci}`, "Daftar faktur gagal dimuat."), [kunci]));
    const semua = load.data?.faktur ?? [], bebas = semua.filter((f) => f.keadaan !== "terpakai"), q = cari.trim().toLowerCase();
    const rows = bebas.filter((f) => (!area || areaDari(f) === area) && (!divisi || f.divisi === divisi) && (!q || `${f.toko} ${f.customerNo} ${f.nomor}`.toLowerCase().includes(q))), { tampil, lagi } = useSebagian(rows, `${kunci}|${area}|${divisi}|${q}`);
    const terpilihKunci = new Set([...pilih.keys()].map(String));
    const ganti = (next: Set<string>) => { const m = new Map(pilih); for (const f of tampil) { if (next.has(String(f.id))) m.set(f.id, f); else m.delete(f.id); } setPilih(m); };
    const terpilih = [...pilih.values()], nilai = terpilih.reduce((n, f) => n + f.nilai, 0), toko = new Set(terpilih.map((f) => f.customerNo)).size;
    const simpan = async () => { setSibuk(true); setGalat(""); try { const r = await tindakKirim("muat", { id: perjalananId, faktur: terpilih.map((f) => f.id) }); onJadi(r.ditambah as number, r.srb as number); } catch (e) { setGalat((e as Error).message); setSibuk(false); ulang(); } };
    return (
        <Section id="muat" title="Pilih faktur yang dibawa" actions={<Button variant="tertiary" onClick={onTutup}>Tutup</Button>}>
            <div className="fi-sect-in">
                <div className="fi-segs" role="group" aria-label="Sumber faktur"><button type="button" aria-pressed={!gagal} onClick={() => setGagal(false)}>Faktur baru</button><button type="button" aria-pressed={gagal} onClick={() => setGagal(true)}>Gagal kirim, kirim ulang</button></div>
                <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))" }}>
                    {!gagal && <FormField label="Tanggal faktur">{(a) => <input {...a} type="date" className="fi-input" value={tanggal} onChange={(e) => { if (e.target.value) setTanggal(e.target.value); }} />}</FormField>}
                    <FormField label="Area">{(a) => <select {...a} className="fi-input" value={area} onChange={(e) => setArea(e.target.value)}><option value="">Semua area</option>{hitung(bebas, areaDari).map(([k, n]) => <option key={k} value={k}>{k} ({n})</option>)}</select>}</FormField>
                    <FormField label="Divisi">{(a) => <select {...a} className="fi-input" value={divisi} onChange={(e) => setDivisi(e.target.value)}><option value="">Semua divisi</option>{hitung(bebas, (f) => f.divisi).map(([k, n]) => <option key={k} value={k}>{k || "Tanpa divisi"} ({n})</option>)}</select>}</FormField>
                    <FormField label="Cari toko atau nomor">{(a) => <input {...a} type="search" className="fi-input" value={cari} onChange={(e) => setCari(e.target.value)} />}</FormField>
                </div>
                {rows.length > 0 && <span className="fi-btnrow"><Button onClick={() => setPilih(new Map([...pilih, ...rows.map((f) => [f.id, f] as const)]))}>Pilih semua ({angka(rows.length)})</Button></span>}
            </div>
            <Tunggu load={load} ulang={ulang} label="Faktur" />
            {load.data && <ResponsiveTable<FakturKirim> title={gagal ? "Menunggu dijadwalkan ulang" : "Belum dimuat"} count={rows.length} rows={tampil} rowKey={(f) => String(f.id)} rowLabel={(f) => `${f.nomor} ${f.toko}`} selected={terpilihKunci} onSelectedChange={ganti}
                empty={{ title: bebas.length ? "Tidak ada yang cocok dengan saringan" : gagal ? "Tidak ada nota gagal kirim" : semua.length ? "Semua faktur tanggal ini sudah dimuat" : "Belum ada faktur pada tanggal ini", message: bebas.length || gagal || semua.length ? undefined : "Faktur masuk dari Accurate beberapa kali sehari. Coba tanggal lain bila memang belum waktunya." }}
                columns={[{ key: "toko", header: "Toko", cell: (f) => <>{f.toko}<span className="fi-codes">{f.customerNo}, {areaDari(f)}</span></> }, { key: "nota", header: "Faktur", cell: (f) => <>{f.nomor}<span className="fi-codes">{f.divisi}, {tanggalPendek(f.tanggal)}</span></> },
                    { key: "alamat", header: "Alamat", secondary: true, cell: (f) => f.alamat || "Belum ada" }, ...(gagal ? [{ key: "dulu", header: "Percobaan terakhir", cell: (f: FakturKirim) => `Driver ${f.driver ?? "-"}` }] : []), { key: "nilai", header: "Nilai", align: "end" as const, cell: (f) => <span className="fi-tnum">{rp(f.nilai)}</span> }]}
                mobileItem={(f) => <BarisPonsel pilih={{ label: `Pilih ${f.nomor} ${f.toko}`, set: terpilihKunci, kunci: String(f.id), ganti }} doc={f.nomor} amount={rp(f.nilai)} title={f.toko} meta={`${areaDari(f)}, ${f.divisi}`} badge={f.keadaan === "ulang" ? <StatusBadge tone="warn">Kirim ulang</StatusBadge> : undefined} />} />}
            {lagi}
            <div className="fi-sect-in">
                {galat && <MessageStrip tone="neg" title="Belum dimuat.">{galat}</MessageStrip>}
                <span className="fi-btnrow"><Button variant="primary" busy={sibuk} disabled={!terpilih.length || terpilih.length > 300} disabledReason={terpilih.length > 300 ? "Paling banyak 300 faktur sekali muat" : "Pilih fakturnya dulu"} onClick={() => void simpan()}>Muat {terpilih.length ? `${angka(terpilih.length)} faktur` : "faktur"}</Button>
                    {terpilih.length > 0 && <><span className="fi-small" role="status">{angka(toko)} kode toko, {rp(nilai)}</span><Button variant="tertiary" onClick={() => setPilih(new Map())}>Kosongkan pilihan</Button></>}</span>
            </div>
        </Section>
    );
}
